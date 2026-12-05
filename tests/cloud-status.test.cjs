const {test}=require("node:test");
const assert=require("node:assert/strict");
const {readFileSync}=require("node:fs");
const {join}=require("node:path");
const {runInNewContext}=require("node:vm");

const context={window:{}};
runInNewContext(readFileSync(join(__dirname,"../src/cloud-status.js"),"utf8"),context);
const {transferDetails}=context.window.DDCloudStatus;
const details=report=>JSON.parse(JSON.stringify(transferDetails(report)));

test("Dropbox reports separate upload and download metrics",()=>{
  assert.deepEqual(details("Dropbox\nSyncing (2,656 files remaining)\nDownloading 900 files (3,069 KB/sec, 2 mins left)\nUploading 1 file (2 MB of 4 MB, 50%)"),{
    files:[],
    transfers:[
      {label:"同期",fields:[["残り","2,656件"]]},
      {label:"ダウンロード",fields:[["ファイル","900件"],["速度","3,069 KB/sec"],["残り時間","2 mins"]]},
      {label:"アップロード",fields:[["ファイル","1件"],["転送量","2 MB of 4 MB"],["進捗","50%"]]},
    ],
  });
});

test("Dropbox recognises named transfers without mistaking counts for names",()=>{
  const result=details('Dropbox\n同期中「見積書.xlsx」\nSyncing 3 files.txt\nDownloading "資料/動画.mp4" (10%)\nDownloading 2 files...');
  assert.deepEqual(result.files,["見積書.xlsx","3 files.txt","資料/動画.mp4"]);
  assert.deepEqual(result.transfers,[{label:"ダウンロード",fields:[["進捗","10%"]]},
    {label:"ダウンロード",fields:[["ファイル","2件"]]}]);
});

test("paused Dropbox sync suppresses stale active transfer details",()=>{
  assert.deepEqual(details("Dropbox\nSyncing paused until 8 pm\nUploading yesterday.txt"),{files:[],transfers:[]});
});
