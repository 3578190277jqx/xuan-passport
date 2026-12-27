"""Serial tests use local byte fixtures only. No USB or network access."""
import contextlib
import io
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from tools import card


def block(y1, y2, pixel=b"00f8"):
    prefix = f"#SHOT 0 {y1} 239 {y2} ".encode()
    return prefix + pixel * (240 * (y2 - y1 + 1)) + b"\r\n"


END = b"#SHOTEND\r\n"
FRAME = b"log line\n" + b"".join(block(y, y + 39) for y in range(0, 320, 40)) + END


class Link:
    def __init__(self, *responses):
        self.responses = iter(responses)
        self.writes = []

    def reset_input_buffer(self):
        self.buf = b""

    def write(self, msg):
        self.writes.append(msg)
        self.buf = next(self.responses)

    def read(self, n):
        result, self.buf = self.buf[:n], self.buf[n:]
        return result


class TestConsole(unittest.TestCase):
    def test_detect_one_badge_or_require_selection(self):
        def device(port, vid=0x303A):
            return SimpleNamespace(device=port, vid=vid, pid=0x1001)
        self.assertEqual(card.select_port([device("COM3", 1), device("COM4")]), "COM4")
        with self.assertRaises(ValueError):
            card.select_port([device("COM5"), device("COM4")])
        with self.assertRaises(ValueError):
            card.select_port([device("COM3", 1)])
        self.assertEqual(card.select_port([], "/dev/test"), "/dev/test")

    def test_control_lines_deasserted_at_open(self):
        class Port:
            def __init__(self, port, baud, **kwargs):
                self.port = port
                self.dtr = self.rts = True
            def open(self):
                self.settings = (self.port, self.dtr, self.rts)
        link = card.open_console(SimpleNamespace(Serial=Port), "COM4")
        self.assertEqual(link.settings, ("COM4", False, False))

    def test_diagnostics_filter_other_serial_messages(self):
        with patch.object(card, "read", return_value=b"#INFO hidden\n#BATTERY soc=0 mv=unknown\r\n"):
            self.assertEqual(card.command(Link(b""), "battery", 1), "#BATTERY soc=0 mv=unknown")
        with patch.object(card, "read", return_value=b"#INFO hidden\n#STATUS wifi=1\r\n"):
            self.assertEqual(card.command(Link(b""), "status", 1), "#STATUS wifi=1")
        with patch.object(card, "read", return_value=b"#BATTERY soc=101 mv=4000\n"):
            with self.assertRaises(ValueError):
                card.command(Link(b""), "battery", 1)
        link = Link()
        for cmd in ("refresh\nreboot", "x" * 256, ""):
            with self.assertRaises(ValueError):
                card.command(link, cmd, 1)
        self.assertEqual(link.writes, [])

    def test_complete_frame_and_out_of_order_blocks(self):
        self.assertEqual(card.decode_frame(FRAME), b"\x00\xf8" * 76800)
        frame = card.decode_frame(block(160, 319, b"1f00") + block(0, 159) + END)
        self.assertEqual(frame, b"\x00\xf8" * 38400 + b"\x1f\x00" * 38400)

    def test_only_retry_missing_read_only_queries(self):
        link = Link(b"", b"")
        with patch.object(card, "read", side_effect=[b"", b"#STATUS uptime_s=12\n"]):
            self.assertEqual(card.command(link, "status", 1), "#STATUS uptime_s=12")
        self.assertEqual(link.writes, [b"status\n"] * 2)
        with patch.object(card, "read", side_effect=[b"I (203) startup log\n", b"#DISPLAY mode=desk\n"]):
            link = Link(b"", b"")
            self.assertEqual(card.command(link, "display", 1), "#DISPLAY mode=desk")
            self.assertEqual(link.writes, [b"display\n"] * 2)
        with patch.object(card, "read", return_value=b"#ERR invalid command\n"):
            link = Link(b"")
            with self.assertRaises(ValueError):
                card.command(link, "status", 1)
            self.assertEqual(link.writes, [b"status\n"])
        for action in ("key down", "sleep 1", "reboot", "refresh"):
            with patch.object(card, "read", return_value=b""):
                link = Link(b"")
                self.assertEqual(card.command(link, action, 1), "")
                self.assertEqual(link.writes, [(action + "\n").encode()])

    def test_sync_time_and_display_status(self):
        with patch.object(card, "formatdate", return_value="Sat, 26 Dec 2026 10:35:00 GMT") as fmt:
            link = Link(b"")
            with patch.object(card, "read", return_value=b"log\n#OK time\r\n"):
                self.assertIn("北京时间", card.sync_time(link))
            fmt.assert_called_once_with(usegmt=True)
            self.assertEqual(link.writes, [b"time Sat, 26 Dec 2026 10:35:00 GMT\n"])
        with patch.object(card, "read", return_value=b"#OK key\n"):
            with self.assertRaises(ValueError):
                card.sync_time(Link(b""))
            with self.assertRaises(ValueError):
                card.command(Link(b"", b""), "display", 1)
        with patch.object(card, "read", return_value=b"#INFO hidden\n#DISPLAY mode=rotate synced=1\r\n"):
            self.assertEqual(card.command(Link(b""), "display", 1), "#DISPLAY mode=rotate synced=1")

    def test_reject_bad_frames(self):
        for data in (FRAME[:-len(END)], block(0, 279) + END,
                     FRAME[:-len(END)] + b"#SHOTERR interrupted\n" + END,
                     block(0, 39) + FRAME, b"#SHOT 0 0 240 0 0000\n" + END,
                     b"#SHOT 0 0 0 0 zzzz\n" + END, b"#SHOT 0 0 1 0 00\n" + END):
            with self.assertRaises(ValueError):
                card.decode_frame(data)

    def test_retry_never_combines_frames(self):
        bad = block(0, 279) + END
        link = Link(bad, FRAME)
        with contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(len(card.capture(link)), 153600)
            self.assertEqual(link.writes, [b"shot\n"] * 2)
            broken = Link(bad, block(280, 319) + END, bad)
            with self.assertRaises(ValueError):
                card.capture(broken)
            self.assertEqual(len(broken.writes), 3)

    def test_rgb565_channel_order_and_legacy_output_size(self):
        from PIL import Image
        pixels = b"\x00\xf8\xe0\x07\x1f\x00" * (76800 // 3)
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "sample.png"
            card.save_frame(pixels, path)
            with Image.open(path) as image:
                self.assertEqual(image.size, (480, 640))
                self.assertEqual([image.getpixel((x, 0)) for x in (0, 2, 4)],
                                 [(255, 0, 0), (0, 255, 0), (0, 0, 255)])


if __name__ == "__main__":
    unittest.main()
