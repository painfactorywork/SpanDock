const {readFileSync}=require("node:fs");
const {join}=require("node:path");
const {runInNewContext}=require("node:vm");
const assert=require("node:assert/strict");
const test=require("node:test");

function setup(handler){
  const storage=new Map();
  const localStorage={getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value),removeItem:key=>storage.delete(key)};
  const window={};
  runInNewContext(readFileSync(join(__dirname,"../src/sns-data.js"),"utf8"),{window,localStorage,URL,URLSearchParams});
  const invoke=async(cmd,args)=>JSON.stringify(await handler(cmd,args));
  return {sns:window.DDSns,invoke,storage};
}

test("Instagram IG... token uses graph.instagram.com and saves username",async()=>{
  const calls=[];
  const {sns,invoke}=setup((cmd,args)=>{
    calls.push(args);
    return {user_id:"123",username:"ig_creator",followers_count:420};
  });
  const count=await sns.authorize(invoke,"instagram","","IGAAtestToken123");
  assert.equal(count,420);
  assert.match(calls[0].url,/^https:\/\/graph\.instagram\.com\/me\?/);
  const snap=sns.snapshot("instagram");
  assert.equal(snap.length,1);
  assert.equal(snap[0].id,"ig_creator");
  assert.equal(snap[0].authKind,"instagram_login");
  assert.equal(calls[0].bearer,"IGAAtestToken123");
  assert.equal(calls[0].url.includes("access_token"),false);
});

test("Instagram distinguishes network failure, invalid tokens and missing permissions without exposing secrets",async()=>{
  for(const [failure,expected] of [
    ["NETWORK_CONNECT",/認証の成否は未確認/],
    ["NETWORK_TIMEOUT",/タイムアウト/],
    ['HTTP 400: {"error":{"code":190,"error_subcode":463,"message":"private-token"}}',/Meta 190 \/ 463/],
    ['HTTP 403: {"error":{"code":200}}',/pages_read_engagement/],
    ['HTTP 400: {"error":{"code":100}}',/Meta 100/],
  ]){
    const {sns,invoke,storage}=setup(()=>{throw Error(failure);});
    await assert.rejects(()=>sns.authorize(invoke,"instagram","","EAAtest"),error=>{
      assert.match(error.message,expected);
      assert.equal(error.message.includes("private-token"),false);
      return true;
    });
    assert.equal(storage.size,0);
  }
});

test("Instagram checks API error payload even on a successful HTTP response",async()=>{
  const {sns,invoke}=setup(()=>({error:{code:190}}));
  await assert.rejects(()=>sns.authorize(invoke,"instagram","","IGtest"),/Meta 190/);
});

test("Instagram Login recovers from Meta 100 on the combined profile request",async()=>{
  const {sns,invoke}=setup((cmd,{url,bearer})=>{
    const path=new URL(url);
    assert.equal(bearer,"IGTestToken");
    assert.equal(path.hostname,"graph.instagram.com");
    assert.equal(path.searchParams.has("access_token"),false);
    if(path.pathname==="/me"&&path.searchParams.get("fields")==="id,username")return {id:"17841400001",username:"creator"};
    if(path.pathname==="/v21.0/17841400001")return {followers_count:87};
    return {error:{code:100,message:"Unsupported field on /me"}};
  });
  assert.equal(await sns.authorize(invoke,"instagram","","IGTestToken"),87);
  assert.equal(sns.snapshot("instagram")[0].id,"creator");
});

test("Facebook Login resolves a Facebook page ID to the linked Instagram account on Meta 100",async()=>{
  const {sns,invoke}=setup((cmd,{url})=>{
    const path=new URL(url);
    assert.equal(path.pathname,"/v21.0/123456");
    if(path.searchParams.get("fields").startsWith("instagram_business_account")){
      return {instagram_business_account:{id:"17841400001",username:"creator",followers_count:64}};
    }
    return {error:{code:100,message:"Unsupported field on a Page"}};
  });
  assert.equal(await sns.authorize(invoke,"instagram","123456","EAATestToken"),64);
  assert.equal(sns.accounts("instagram")[0].ig_user_id,"17841400001");
});

test("Facebook Login retries page discovery with only instagram_business_account on Meta 100",async()=>{
  const {sns,invoke}=setup((cmd,{url})=>{
    const path=new URL(url);
    assert.equal(path.pathname,"/v21.0/me/accounts");
    if(path.searchParams.get("fields").includes("connected_instagram_account"))return {error:{code:100}};
    return {data:[{instagram_business_account:{id:"17841400001",username:"creator",followers_count:32}}]};
  });
  assert.equal(await sns.authorize(invoke,"instagram","","EAATestToken"),32);
});

test("Facebook Login retries without field expansion and uses the returned page token for metrics",async()=>{
  const {sns,invoke,storage}=setup((cmd,{url,bearer})=>{
    const path=new URL(url);
    if(path.pathname==="/v21.0/me/accounts"){
      if(path.searchParams.get("fields")==="id,access_token,instagram_business_account"){
        return {data:[{id:"321",access_token:"page-only",instagram_business_account:{id:"123"}}]};
      }
      return {error:{code:100}};
    }
    assert.equal(path.pathname,"/v21.0/123");
    if(bearer==="EAATestToken")return {error:{code:100}};
    assert.equal(bearer,"page-only");
    assert.equal(path.searchParams.has("access_token"),false);
    return {id:"123",username:"creator",followers_count:72};
  });
  assert.equal(await sns.authorize(invoke,"instagram","","EAATestToken"),72);
  assert.equal(sns.snapshot("instagram")[0].id,"creator");
  assert.equal(storage.get(sns.accountsKey).includes("page-only"),false);
  const [row]=await sns.refresh(invoke,"instagram");
  assert.equal(row.count,72);
  assert.equal(row.error,null);
});

test("Instagram retries with the supplied user token if only the derived Facebook Page token expired",async()=>{
  const {sns,invoke,storage}=setup((cmd,{url,bearer})=>{
    const path=new URL(url);
    if(path.pathname==="/v21.0/me/accounts")return {data:[{access_token:"expired-page",instagram_business_account:{id:"42"}}]};
    if(bearer==="expired-page")return {error:{code:190,error_subcode:463}};
    assert.equal(bearer,"EAACurrent");
    return {id:"42",username:"creator",followers_count:120};
  });
  assert.equal(await sns.authorize(invoke,"instagram","","EAACurrent"),120);
  assert.doesNotMatch(storage.get(sns.accountsKey),/expired-page/);
});

test("Instagram marks a saved expired token for reauthentication and preserves the last count",async()=>{
  const {sns,invoke,storage}=setup(()=>({error:{code:190,error_subcode:463}}));
  storage.set(sns.accountsKey,JSON.stringify([{platform:"instagram",id:"creator",auth_kind:"instagram_login",key:"expired",last_count:120}]));
  const [row]=await sns.refresh(invoke,"instagram");
  assert.equal(row.needsAuth,true);
  assert.equal(row.count,120);
  assert.match(row.error,/保存済みのInstagramトークンが失効/);
});

test("Facebook Login reports whether Meta 100 occurred at page discovery or metrics lookup",async()=>{
  const denied=setup(()=>({error:{code:100,message:"private"}}));
  await assert.rejects(denied.sns.authorize(denied.invoke,"instagram","","EAATestToken"),/Facebookページの取得段階.*Meta 100/);
  const metrics=setup((cmd,{url})=>{
    if(url.includes("/me/accounts"))return {data:[{instagram_business_account:{id:"123"}}]};
    return {error:{code:100,message:"private"}};
  });
  await assert.rejects(metrics.sns.authorize(metrics.invoke,"instagram","","EAATestToken"),/フォロワー数の取得を拒否.*Meta 100/);
});

test("Instagram imports linked accounts across pages from an existing Facebook login without replacing other credentials",async()=>{
  const {sns,invoke,storage}=setup((cmd,{url,bearer})=>{
    const path=new URL(url);
    assert.equal(path.origin,"https://graph.facebook.com");
    assert.equal(bearer,"EAAExisting");
    assert.equal(path.pathname,"/v21.0/me/accounts");
    if(path.searchParams.get("after")==="second-page")return {data:[
      {instagram_business_account:{id:"101",username:"Original",followers_count:12}},
      {instagram_business_account:{id:"103",username:"third",followers_count:32}}
    ]};
    return {data:[{instagram_business_account:{id:"101",username:"Original",followers_count:12}},
      {instagram_business_account:{id:"102",username:"Other",followers_count:22}}],
      paging:{next:"https://do-not-follow.invalid/?access_token=ignored",cursors:{after:"second-page"}}};
  });
  storage.set(sns.accountsKey,JSON.stringify([
    {platform:"instagram",id:"Original",ig_user_id:"101",auth_kind:"facebook_login",key:"EAAExisting"},
    {platform:"instagram",id:"other",auth_kind:"instagram_login",key:"IGSeparate"},
  ]));
  const result=await sns.importLinkedInstagram(invoke,"Original");
  assert.equal(result.added,1);
  assert.equal(result.existing,2);
  assert.equal(sns.accounts("instagram")[1].key,"IGSeparate");
  assert.equal(sns.snapshot("instagram").find(row=>row.id==="third").count,32);
  assert.equal((await sns.importLinkedInstagram(invoke,"Original")).added,0);
});

test("Instagram adds each linked account while reporting metrics and pages that could not be retrieved",async()=>{
  const {sns,invoke}=setup((cmd,{url})=>{
    const path=new URL(url);
    if(path.searchParams.has("after"))throw Error("NETWORK_TIMEOUT");
    if(path.pathname==="/v21.0/202")return {error:{code:100}};
    return {data:[{instagram_business_account:{id:"201",username:"first",followers_count:5}},
      {instagram_business_account:{id:"202",username:"second"}}],paging:{next:"present",cursors:{after:"later"}}};
  });
  const result=await sns.authorize(invoke,"instagram","","EAATestToken",{allLinked:true});
  assert.equal(result.added,2);
  assert.equal(result.unavailable,1);
  assert.equal(result.incomplete,true);
  assert.match(sns.snapshot("instagram").find(row=>row.id==="second").error,/未取得|取得できません/);
});

test("Instagram EAA... token uses graph.facebook.com and auto-discovers instagram_business_account",async()=>{
  const calls=[];
  const {sns,invoke}=setup((cmd,args)=>{
    calls.push(args);
    if(args.url.includes("/me/accounts")){
      return {data:[{id:"page1",instagram_business_account:{id:"17841400001",username:"fb_linked_ig",followers_count:1280}}]};
    }
    if(args.url.includes("/17841400001?")){
      return {id:"17841400001",username:"fb_linked_ig",followers_count:1295};
    }
    throw Error("unexpected URL: "+args.url);
  });
  const count=await sns.authorize(invoke,"instagram","","EAAQgMtKLfiYTestToken");
  assert.equal(count,1280);
  assert.match(calls[0].url,/^https:\/\/graph\.facebook\.com\/v21\.0\/me\/accounts\?/);
  const snap=sns.snapshot("instagram");
  assert.equal(snap[0].id,"fb_linked_ig");
  assert.equal(snap[0].authKind,"facebook_login");

  const refreshed=await sns.refresh(invoke,"instagram");
  assert.equal(refreshed[0].count,1295);
  assert.match(calls[1].url,/^https:\/\/graph\.facebook\.com\/v21\.0\/17841400001\?/);
});

test("Instagram EAA... token without linked IG business account gives actionable error",async()=>{
  const {sns,invoke}=setup(()=>({data:[]}));
  await assert.rejects(
    ()=>sns.authorize(invoke,"instagram","","EAAQgMtKLfiYNoPage"),
    /リンクされたInstagramプロアカウントが見つかりません/
  );
});

test("Instagram explicitly selected token issuer takes precedence over prefix guessing",async()=>{
  const {sns,invoke}=setup((cmd,args)=>{
    assert.match(args.url,/^https:\/\/graph\.instagram\.com\/me\?/);
    assert.equal(args.bearer,"EAAQuotedTestToken");
    return {user_id:"123",username:"ig_creator",followers_count:420};
  });
  const count=await sns.authorize(invoke,"instagram","",'"Bearer EAAQuotedTestToken"',{loginKind:"instagram_login"});
  assert.equal(count,420);
  assert.equal(sns.snapshot("instagram")[0].authKind,"instagram_login");
});

test("X sends copied and legacy app-only Bearer tokens in the wire format required by X",async()=>{
  const calls=[];
  const {sns,invoke}=setup((cmd,args)=>{
    calls.push(args);
    return {data:{public_metrics:{followers_count:777}}};
  });
  const wire="AAAAAAAAAAAAAAAAAAAAAMLheAAAAAAA0%2BuSeid%2Ftest%3D";
  assert.equal(await sns.authorize(invoke,"x","@my_x_user",wire),777);
  assert.equal(calls[0].bearer,wire);
  assert.match(calls[0].url,/\/2\/users\/by\/username\/my_x_user\?/);
  assert.equal(await sns.authorize(invoke,"x","@my_x_user",decodeURIComponent(wire)),777);
  assert.equal(calls[1].bearer,wire);
});

test("X identifies an OAuth 1.0a Access Token before attempting Bearer authentication",async()=>{
  const {sns,invoke}=setup(()=>{assert.fail("the credential must not reach the Bearer endpoint");});
  await assert.rejects(sns.authorize(invoke,"x","fixture","123456789-fixtureTokenOnlyExample123456"),/OAuth 1\.0a/);
});

test("X retries a saved decoded Bearer token once after upgrading",async()=>{
  const calls=[];
  const {sns,invoke,storage}=setup((_,args)=>{calls.push(args);throw Error("HTTP 401");});
  const key="AAAAAAAAAAAAAA+test/value=";
  storage.set(sns.accountsKey,JSON.stringify([{platform:"x",id:"fixture",auth_kind:"x_bearer",key,requires_reauth:true}]));
  await sns.refresh(invoke,"x");
  await sns.refresh(invoke,"x");
  assert.equal(calls.length,1);
  assert.equal(calls[0].bearer,encodeURIComponent(key));
  assert.ok(sns.snapshot("x")[0].needsAuth);
});

test("X reports different status and actionable guidance for billing and API access errors",async()=>{
  for(const [code,expected] of [[402,/請求・クレジット.*HTTP 402/],[403,/HTTP 403.*APIアクセス/]]){
    const {sns,invoke}=setup(()=>{throw Error(`HTTP ${code}: private-field`);});
    await assert.rejects(sns.authorize(invoke,"x","fixture","shortBearer"),error=>{
      assert.match(error.message,expected);
      assert.equal(error.message.includes("private-field"),false);
      return true;
    });
  }
});

test("YouTube permission errors give YouTube-specific API key and quota guidance",async()=>{
  const cases=[
    ["SERVICE_DISABLED",/有効にしてください/],
    ["API_KEY_SERVICE_BLOCKED",/APIの制限/],
    ["API_KEY_HTTP_REFERRER_BLOCKED",/アプリケーション制限/],
    ["quotaExceeded",/割り当て上限/],
    ["API_KEY_INVALID",/有効なYouTube Data API用のAPIキー/],
    ["permissionDenied",/YouTube Data APIのリクエストを拒否/],
  ];
  for(const [reason,guidance] of cases){
    const {sns,invoke}=setup(()=>{throw Error('HTTP 403: '+JSON.stringify({error:{message:"private",details:[{reason}]}}));});
    await assert.rejects(sns.authorize(invoke,"youtube","@fixture","fixtureKey"),error=>{
      assert.match(error.message,guidance);
      assert.match(error.message,/HTTP 403/);
      assert.doesNotMatch(error.message,/instagram_basic|private/);
      return true;
    });
  }
});

test("YouTube asks for an API key before making a request if an OAuth access token is pasted",async()=>{
  const {sns,invoke,storage}=setup(()=>assert.fail("No network request should be made"));
  await assert.rejects(sns.authorize(invoke,"youtube","@fixture","ya29.fixture"),/APIキーを入力してください/);
  assert.equal(storage.size,0);
});

test("X OAuth 2.0 Client ID with Base64 characters stores tokens and follower count",async()=>{
  const {sns}=setup(()=>({}));
  const rawInvoke=async(cmd,args)=>{
    assert.equal(cmd,"connect_x_oauth");
    assert.equal(args.clientId,"b1J3eXClient:1=");
    return {username:"oauth_user",followers:950,tokens:{access_token:"tok1",refresh_token:"ref1",expires_in:7200}};
  };
  await sns.authorizeX(rawInvoke,"b1J3eXClient:1=",{state:"s",verifier:"v",challenge:"c"},()=>true);
  const snap=sns.snapshot("x");
  assert.equal(snap.length,1);
  assert.equal(snap[0].id,"oauth_user");
  assert.equal(snap[0].count,950);
});

test("X browser reauthorization updates a legacy handle in place",async()=>{
  const {sns,storage}=setup(()=>({}));
  storage.set(sns.accountsKey,JSON.stringify([{platform:"x",id:"@Legacy_User",key:"",requires_reauth:true,last_count:12}]));
  const browser=async()=>({username:"legacy_user",followers:15,tokens:{access_token:"fresh",refresh_token:"next",expires_in:7200}});
  await sns.authorizeX(browser,"client-id",{},()=>true,"@Legacy_User");
  const [row]=sns.snapshot("x");
  assert.equal(sns.snapshot("x").length,1);
  assert.equal(row.needsAuth,false);
  assert.equal(row.count,15);
});

test("X retains a successful browser authorization during HTTP 402 and can finish it later",async()=>{
  const {sns,storage,invoke}=setup((command,args)=>{
    assert.equal(command,"http_get");
    assert.equal(args.bearer,"authorized-fixture");
    return {data:{username:"verified",public_metrics:{followers_count:9}}};
  });
  const saved=[{platform:"x",id:"verified",key:"previous",requires_reauth:true}];
  storage.set(sns.accountsKey,JSON.stringify(saved));
  const browser=async()=>({username:null,profile_error:"Xプロフィールを取得できませんでした（HTTP 402）",
    tokens:{access_token:"authorized-fixture",refresh_token:"refresh-fixture",expires_in:7200}});
  await sns.authorizeX(browser,"client-id",{},()=>true,"verified");
  assert.match(sns.pendingXStatus(),/HTTP 402/);
  assert.equal(sns.accounts("x")[0].key,"previous");
  await sns.retryPendingX(invoke);
  assert.equal(sns.pendingXStatus(),"");
  assert.equal(sns.snapshot("x")[0].count,9);
  assert.equal(sns.snapshot("x")[0].needsAuth,false);
});

test("X keeps the selected account intact when a pending grant belongs to a different user",async()=>{
  const {sns,storage,invoke}=setup(()=>({data:{username:"other"}}));
  storage.set(sns.accountsKey,JSON.stringify([{platform:"x",id:"selected",key:"previous",requires_reauth:true}]));
  await sns.authorizeX(async()=>({username:null,profile_error:"HTTP 402",tokens:{access_token:"new",expires_in:7200}}),
    "client-id",{},()=>true,"selected");
  await assert.rejects(sns.retryPendingX(invoke),/別のXアカウント/);
  assert.equal(sns.accounts("x")[0].key,"previous");
});

test("X browser reauthorization leaves the selected account intact if a different one is approved",async()=>{
  const {sns,storage}=setup(()=>({}));
  const account={platform:"x",id:"legacy_user",key:"",requires_reauth:true};
  storage.set(sns.accountsKey,JSON.stringify([account]));
  const browser=async()=>({username:"another_user",tokens:{access_token:"fresh",expires_in:7200}});
  await assert.rejects(sns.authorizeX(browser,"client-id",{},()=>true,account.id),/別のXアカウント/);
  assert.equal(storage.get(sns.accountsKey),JSON.stringify([account]));
});

test("X can renew an expired or rejected access token without asking for a new authorization",async()=>{
  for(const key of ["","old-access"]){
    const {sns,storage}=setup(()=>({}));
    const calls=[];
    storage.set(sns.accountsKey,JSON.stringify([{platform:"x",id:"profile",auth_kind:"x_oauth",key,client_id:"client-id",refresh_token:"refresh",expires_at_ms:Date.now()+3600_000}]));
    const [row]=await sns.refresh(async(cmd,args)=>{
      calls.push(cmd);
      if(cmd==="refresh_x_oauth")return {access_token:"new-access",refresh_token:"next",expires_in:7200};
      if(args.bearer==="old-access")throw Error("HTTP 401: expired");
      assert.equal(args.bearer,"new-access");
      return JSON.stringify({data:{public_metrics:{followers_count:86}}});
    },"x");
    assert.equal(row.needsAuth,false);
    assert.equal(row.count,86);
    assert.equal(calls.filter(cmd=>cmd==="refresh_x_oauth").length,1);
  }
});

test("X only asks to reauthorize after definitive refresh revocation",async()=>{
  for(const [failure,expected] of [["X_REFRESH_REVOKED",true],["NETWORK_TIMEOUT",false]]){
    const {sns,storage}=setup(()=>({}));
    storage.set(sns.accountsKey,JSON.stringify([{platform:"x",id:"profile",auth_kind:"x_oauth",key:"old",client_id:"client-id",refresh_token:"refresh",expires_at_ms:Date.now()-1000}]));
    const [row]=await sns.refresh(async()=>{throw Error(failure);},"x");
    assert.equal(row.needsAuth,expected);
  }
});

test("X records a 403 on the selected account separately from its authentication state",async()=>{
  const {sns,storage}=setup(()=>({}));
  storage.set(sns.accountsKey,JSON.stringify([{platform:"x",id:"Profile",key:"",requires_reauth:true}]));
  await assert.rejects(sns.authorizeX(async()=>{throw Error("Xプロフィールを取得できませんでした（HTTP 403）");},"client-id",{},()=>true,"Profile"),/HTTP 403/);
  assert.match(sns.snapshot("x")[0].error,/HTTP 403/);
  assert.equal(sns.accounts("x")[0].key,"");
});
