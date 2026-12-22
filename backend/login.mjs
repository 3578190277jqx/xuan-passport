import {chrome,launchChrome,closeConnection} from './src/chrome-shim.mjs';
await launchChrome();for(const url of ['https://creator.douyin.com/','https://creator.xiaohongshu.com/','https://www.douyin.com/','https://www.xiaohongshu.com/explore'])await chrome.tabs.create({url,active:true});closeConnection();console.log('Sign in manually in the dedicated Chrome window. No messages are opened.');
