#!/usr/bin/env python3
"""XUAN Passport USB console. Set CARD_PORT to select a particular badge."""
import argparse
import os
import re
import sys
import time
from email.utils import formatdate

WIDTH, HEIGHT = 240, 320
USB_ID = (0x303A, 0x1001)
BATTERY = re.compile(rb"#BATTERY soc=(unknown|100|[1-9]?[0-9]) mv=(unknown|[0-9]{4})")


def select_port(devices, explicit=None):
    if explicit:
        return explicit
    ports = [p.device for p in devices if (p.vid, p.pid) == USB_ID]
    if len(ports) == 1:
        return ports[0]
    if ports:
        raise ValueError("检测到多个 ESP 串口，请用 CARD_PORT 指定工牌：" + ", ".join(ports))
    raise ValueError("未识别到工牌，请检查 USB 数据线或设置 CARD_PORT 指定串口。")


def open_console(serial, port):
    # Set the control lines before opening to avoid a reset during diagnostics.
    link = serial.Serial(None, 460800, timeout=0.12, write_timeout=2)
    link.port = port
    link.dtr = False
    link.rts = False
    link.open()
    if hasattr(link, "set_buffer_size"):
        try:
            link.set_buffer_size(rx_size=1024 * 1024, tx_size=65536)
        except (OSError, NotImplementedError):
            pass
    return link


def read(link, seconds, until=None):
    deadline = time.monotonic() + seconds
    buf = bytearray()
    while time.monotonic() < deadline:
        buf.extend(link.read(65536))
        if until and until in buf:
            break
        if until and len(buf) > 4 * WIDTH * HEIGHT + 65536:
            raise ValueError("截图数据超出上限")
    return bytes(buf)


def decode_frame(data):
    """Require one complete, non-overlapping RGB565 frame, in any tile order."""
    frame = bytearray(WIDTH * HEIGHT * 2)
    seen = bytearray(WIDTH * HEIGHT)
    for line in data.splitlines():
        if line.startswith(b"#SHOTERR"):
            raise ValueError("工牌截图被中断或内存不足")
        if line == b"#SHOTEND":
            if all(seen):
                return bytes(frame)
            raise ValueError(f"截图不完整，收到 {sum(seen)}/{len(seen)} 像素")
        if not line.startswith(b"#SHOT "):
            continue
        fields = line.split()
        if len(fields) != 6:
            raise ValueError("截图数据块格式错误")
        x1, y1, x2, y2 = map(int, fields[1:5])
        if not (0 <= x1 <= x2 < WIDTH and 0 <= y1 <= y2 < HEIGHT):
            raise ValueError("截图坐标越界")
        width, height = x2 - x1 + 1, y2 - y1 + 1
        if len(fields[5]) != width * height * 4:
            raise ValueError("截图数据块长度错误")
        raw = bytes.fromhex(fields[5].decode("ascii"))
        for row in range(height):
            start = (y1 + row) * WIDTH + x1
            end = start + width
            if any(seen[start:end]):
                raise ValueError("截图数据块重叠")
            seen[start:end] = b"\1" * width
            frame[2 * start:2 * end] = raw[2 * row * width:2 * (row + 1) * width]
    raise ValueError("未收到截图结束标记")


def capture(link):
    for attempt in range(3):
        link.reset_input_buffer()
        link.write(b"shot\n")
        try:
            return decode_frame(read(link, 45, b"#SHOTEND"))
        except ValueError as exc:
            if attempt == 2:
                raise
            print(f"{exc}，重新抓取…", file=sys.stderr)


def save_frame(frame, filename):
    from PIL import Image
    image = Image.frombytes("RGB", (WIDTH, HEIGHT), frame, "raw", "BGR;16")
    image.resize((WIDTH * 2, HEIGHT * 2), Image.Resampling.NEAREST).save(filename)


def command(link, line, seconds):
    if not line or any(c in line for c in "\r\n\0") or len(line.encode()) >= 256:
        raise ValueError("指令须为一行，且不超过 255 字节")
    link.reset_input_buffer()
    link.write((line + "\n").encode())
    response = read(link, seconds)
    # After reset the USB console can return only startup logs. Retry just
    # read-only diagnostics, never a key event, configuration write or reboot.
    if line in ("status", "display", "battery"):
        prefix = b"#" + line.upper().encode("ascii") + b" "
        if not any(row.startswith((prefix, b"#ERR")) for row in response.splitlines()):
            link.write((line + "\n").encode())
            response = read(link, seconds)
    if line == "battery":
        for row in response.splitlines():
            if BATTERY.fullmatch(row):
                return row.decode("ascii")
        raise ValueError("没有收到电池读数，请确认已安装支持 battery 指令的固件。")
    if line in ("status", "display"):
        for row in response.splitlines():
            if row.startswith(prefix):
                return row.decode("utf-8", "replace")
        raise ValueError(f"没有收到运行状态，请确认已安装支持 {line} 指令的固件。")
    return "\n".join(s for s in response.decode("utf-8", "replace").splitlines()
                     if s.startswith("#") or "maitian" in s)


def sync_time(link):
    """Set only the badge's display clock. No Wi-Fi or OS clock changes."""
    response = command(link, "time " + formatdate(usegmt=True), 1.5)
    if "#OK time" not in response.splitlines():
        raise ValueError("校时未成功，请确认已安装支持桌面时钟的固件。")
    return "已用电脑时间校准工牌的北京时间。"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_subparsers(dest="mode", required=True)
    cmd = modes.add_parser("cmd", help="例如 cmd battery 或 cmd 'key long'")
    cmd.add_argument("line")
    cmd.add_argument("seconds", nargs="?", type=float, default=1.5)
    modes.add_parser("sync-time", help="通过 USB 用本机时间校准桌面时钟")
    modes.add_parser("shot", help="保存完整屏幕截图").add_argument("filename")
    modes.add_parser("log").add_argument("seconds", nargs="?", type=float, default=5)
    args = parser.parse_args()
    try:
        import serial
        from serial.tools.list_ports import comports
        port = select_port(comports(), os.getenv("CARD_PORT"))
        with open_console(serial, port) as link:
            if args.mode == "cmd":
                print(command(link, args.line, args.seconds))
            elif args.mode == "sync-time":
                print(sync_time(link))
            elif args.mode == "log":
                print(read(link, args.seconds).decode("utf-8", "replace"))
            else:
                save_frame(capture(link), args.filename)
                print("saved", args.filename)
    except (ImportError, ValueError, OSError) as exc:
        sys.exit(str(exc))


if __name__ == "__main__":
    main()
