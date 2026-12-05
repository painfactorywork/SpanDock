"use strict";
window.DDSns = (() => {
  const accountsKey="dd.sns", metricsKey="dd.sns-metrics", pendingXKey="dd.x-oauth-pending";
  const meta={
    youtube:{ico:"▶",label:"YouTube",unit:"チャンネル登録者"},
    x:{ico:"𝕏",label:"X",unit:"フォロワー"},
    instagram:{ico:"◎",label:"Instagram",unit:"フォロワー"},
  };
  function read(key,fallback){
    try{return JSON.parse(localStorage.getItem(key))??fallback;}catch{return fallback;}
  }
  function accounts(platform="all"){
    const saved=read(accountsKey,[]);
    if(!Array.isArray(saved))return [];
    return saved.filter(account=>account&&Object.hasOwn(meta,account.platform)&&(platform==="all"||account.platform===platform));
  }
  const token=account=>account.platform+"\n"+account.id;
  const xHandle=id=>String(id??"").trim().replace(/^@/,"").toLowerCase();
  const xBearerOnWire=key=>/^AAAA/.test(key)&&!key.includes("%")?encodeURIComponent(key):key;
  function canRenewX(account){
    return account.platform==="x"&&account.auth_kind==="x_oauth"&&!!account.client_id&&!!account.refresh_token;
  }
  function requiresAuth(account){
    if(canRenewX(account))return !!account.requires_reauth;
    return account.requires_reauth||(account.expires_at_ms&&account.expires_at_ms<=Date.now())||!account.key;
  }
  function numeric(count){
    return (typeof count==="number"||typeof count==="string"&&count.trim())&&Number.isFinite(+count)&&+count>=0?+count:null;
  }
  function snapshot(platform="all"){
    const cache=read(metricsKey,{});
    return accounts(platform).map(account=>{
      const record=cache[token(account)];
      return {platform:account.platform,id:account.id,authKind:account.auth_kind,count:numeric(record?.count??account.last_count),
        updatedAt:record?.updatedAt??null,needsAuth:Boolean(requiresAuth(account)),error:record?.error??null};
    });
  }
  async function query(invoke,url,bearer=null){
    const endpoint=new URL(url);
    if(["graph.facebook.com","graph.instagram.com"].includes(endpoint.hostname)){
      bearer=endpoint.searchParams.get("access_token")||bearer;
      endpoint.searchParams.delete("access_token");
      url=endpoint.toString();
    }
    const json=JSON.parse(await invoke("http_get",{url,bearer}));
    if(json?.error)throw Error(JSON.stringify({error:json.error}));
    return json;
  }
  function instagramAuthKind(key,fallback){
    if(/^EA/i.test(key))return "facebook_login";
    if(/^IG/i.test(key))return "instagram_login";
    return fallback||"instagram_login";
  }
  function snsTargetError(message){
    const error=Error(message);
    error.userMessage=message;
    return error;
  }
  const isMeta100=error=>/"code"\s*:\s*100\b/.test(String(error));
  const instagramExpired=error=>/"code"\s*:\s*190\b/.test(String(error))&&/"error_subcode"\s*:\s*(463|467)\b/.test(String(error));
  function xAccessError(error){
    const text=String(error), code=text.match(/\bHTTP (\d{3})/)?.[1];
    if(text.includes("X_REFRESH_REVOKED"))return "Xの更新トークンが失効しました。ブラウザーで再認証してください。";
    if(code==="401")return "Xが認証情報を受け付けませんでした（HTTP 401）。認証方法と有効なトークンを確認してください。";
    if(code==="402")return "X APIの請求・クレジットを確認してください（HTTP 402）。X Developer ConsoleのBillingで対象のアプリを確認できます。";
    if(code==="403")return /client IP not allowed/i.test(text)?"Xがこの接続元IPからのアクセスを許可していません（HTTP 403）。Developer ConsoleのIP allowlistを確認してください。":"Xがユーザー情報の取得を許可していません（HTTP 403）。Developer Consoleで対象アプリのAPIアクセスを確認してください。ブラウザー認証では users.read・tweet.read が必要です。";
    if(code==="429")return "X APIの利用上限に達しました（HTTP 429）。時間を置いて再試行してください。";
    return null;
  }
  function rememberXAccessRestriction(id,message){
    if(!id||!/HTTP 40[23]\b/.test(message))return;
    const account=accounts("x").find(item=>xHandle(item.id)===xHandle(id));
    if(!account)return;
    const metrics=read(metricsKey,{}), key=token(account);
    metrics[key]={...metrics[key],error:message};
    localStorage.setItem(metricsKey,JSON.stringify(metrics));
  }
  function youtubeAccessError(error){
    const text=String(error), code=text.match(/\bHTTP (\d{3})/)?.[1];
    const status=code?`（HTTP ${code}）`:"";
    if(/NETWORK_TIMEOUT/i.test(text))return "YouTubeへの接続がタイムアウトしました。時間を置いて再試行してください。";
    if(/NETWORK_CONNECT|NETWORK_REQUEST_FAILED/i.test(text))return "YouTubeに接続できませんでした。ネットワークを確認してください。";
    if(/accessNotConfigured|SERVICE_DISABLED/i.test(text))return "APIキーを作ったGoogle Cloudプロジェクトで YouTube Data API v3 を有効にしてください。"+status;
    if(/API_KEY_SERVICE_BLOCKED/i.test(text))return "Google CloudでAPIキーの「APIの制限」に YouTube Data API v3 を追加してください。"+status;
    if(/API_KEY_(?:HTTP_REFERRER|IP_ADDRESS|ANDROID_APP|IOS_APP)_BLOCKED|(?:ip|referrer|referer)Blocked/i.test(text))return "APIキーのアプリケーション制限で、このPCからのリクエストが拒否されました。Google Cloudの認証情報でキーの制限を確認してください。"+status;
    if(/quotaExceeded|dailyLimitExceeded|rateLimitExceeded/i.test(text)||code==="429")return "YouTube Data APIの割り当て上限に達しました。Google Cloudで対象プロジェクトの割り当てを確認してください。"+status;
    if(/API_KEY_INVALID|API_KEY_EXPIRED|keyInvalid|API key not valid/i.test(text)||code==="401")return "Google Cloudの「認証情報」で発行した有効なYouTube Data API用のAPIキーを入力してください。"+status;
    if(/channelNotFound/i.test(text)||code==="404")return "YouTubeチャンネルが見つかりません。チャンネルの @ハンドル またはチャンネルIDを確認してください。"+status;
    if(/permission|forbidden/i.test(text)||code==="403")return "GoogleがYouTube Data APIのリクエストを拒否しました。APIキーのプロジェクトでYouTube Data API v3の有効化とキー制限を確認してください。"+status;
    return "YouTubeの情報を取得できませんでした。APIキーとチャンネルを確認してください。"+status;
  }
  async function readFacebookInstagram(invoke,chosen,rawKey,rawHint=""){
    let count=numeric(chosen.followers_count);
    if((count===null||!chosen.username)&&chosen.id){
      let detail;
      try{
        const url="https://graph.facebook.com/v21.0/"+encodeURIComponent(chosen.id)+"?fields=id,username,followers_count";
        try{detail=await query(invoke,url,chosen.pageToken||rawKey);}
        catch(error){
          if(!chosen.pageToken||chosen.pageToken===rawKey||!instagramExpired(error))throw error;
          detail=await query(invoke,url,rawKey);
        }
      }catch(error){
        if(isMeta100(error))throw snsTargetError("FacebookページとInstagramの紐付けは見つかりましたが、フォロワー数の取得を拒否されました（Meta 100）。対象のInstagramプロアカウントと、アプリのinstagram_basic・pages_read_engagement権限を確認してください。");
        throw error;
      }
      chosen={...chosen,...detail};
      count=numeric(chosen.followers_count);
    }
    return {id:chosen.username||rawHint||String(chosen.id||""),ig_user_id:chosen.id?String(chosen.id):undefined,auth_kind:"facebook_login",count};
  }
  async function fetchInstagram(invoke,account,{allLinked=false}={}){
    const rawKey=(account.key||"").trim(), key=encodeURIComponent(rawKey);
    const kind=account.auth_kind||instagramAuthKind(rawKey);
    const rawHint=(account.id||"").trim().replace(/^@/,"");
    if(kind==="instagram_login"){
      const get=path=>query(invoke,"https://graph.instagram.com/"+path,rawKey);
      let json;
      try{
        json=await get("me?fields=user_id,username,followers_count");
      }catch(error){
        if(!isMeta100(error))throw error;
      }
      if(!json||numeric(json.followers_count)===null){
        const profile=await get("me?fields=id,username");
        const id=String(profile.id??profile.user_id??json?.user_id??"");
        if(!/^\d+$/.test(id))throw snsTargetError("トークンからInstagramのプロアカウントIDを取得できませんでした。");
        const metrics=await get("v21.0/"+encodeURIComponent(id)+"?fields=followers_count");
        json={...json,...profile,followers_count:metrics.followers_count};
      }
      if(rawHint&&json.username?.toLowerCase()!==rawHint.toLowerCase()&&String(json.user_id??"")!==rawHint&&String(json.id??"")!==rawHint){
        throw snsTargetError("トークンと入力したInstagramアカウントが一致しません。");
      }
      const id=json.username||rawHint||String(json.user_id||json.id||"");
      return {id,auth_kind:"instagram_login",count:id?numeric(json.followers_count):null};
    }
    const directId=allLinked?"":account.ig_user_id||(/^\d+$/.test(rawHint)?rawHint:"");
    if(directId){
      const get=fields=>query(invoke,"https://graph.facebook.com/v21.0/"+encodeURIComponent(directId)+"?fields="+fields,rawKey);
      let json;
      try{
        json=await get("id,username,followers_count");
      }catch(error){
        if(!isMeta100(error)&&!account.ig_user_id)throw error;
        if(!account.ig_user_id){
          const page=await get("instagram_business_account{id,username,followers_count}");
          const instagram=page.instagram_business_account;
          if(!instagram?.id)throw snsTargetError("そのFacebookページにInstagramプロアカウントが見つかりません。アカウント欄を空欄にして連携先を検索してください。");
          return {id:instagram.username||String(instagram.id),ig_user_id:String(instagram.id),auth_kind:"facebook_login",count:numeric(instagram.followers_count)};
        }
        if(!isMeta100(error)&&!/\bHTTP 403\b|"code"\s*:\s*(10|200)\b/.test(String(error)))throw error;
      }
      if(json){
        if(json.id&&String(json.id)!==String(directId)){
          throw snsTargetError("APIから返されたInstagram IDが入力したIDと一致しません。");
        }
        return {id:json.username||rawHint||directId,ig_user_id:String(json.id||directId),auth_kind:"facebook_login",count:numeric(json.followers_count)};
      }
    }
    const candidates=[];
    const pushCandidate=(item,pageToken)=>{
      if(item&&(item.id||item.username)&&!candidates.some(candidate=>
        (item.id&&String(candidate.id)===String(item.id))||
        (item.username&&candidate.username?.toLowerCase()===item.username.toLowerCase())
      ))candidates.push({...item,pageToken});
    };
    let lastError=null;
    try{
      const get=(fields,after="")=>query(invoke,"https://graph.facebook.com/v21.0/me/accounts?fields="+fields+"&limit=100"+(after?"&after="+encodeURIComponent(after):""),rawKey);
      let fields="instagram_business_account{id,username,followers_count},connected_instagram_account{id,username,followers_count}";
      let pages;
      try{
        pages=await get(fields);
      }catch(error){
        if(!isMeta100(error))throw error;
        try{
          fields="instagram_business_account{id,username,followers_count}";
          pages=await get(fields);
        }catch(fallbackError){
          if(!isMeta100(fallbackError))throw fallbackError;
          fields="id,access_token,instagram_business_account";
          pages=await get(fields);
        }
      }
      const visited=new Set();
      for(;;){
        for(const page of pages?.data||[]){
          pushCandidate(page?.instagram_business_account,page?.access_token);
          pushCandidate(page?.connected_instagram_account,page?.access_token);
        }
        if(!pages?.paging?.next)break;
        const after=pages.paging.cursors?.after;
        if(typeof after!=="string"||!after||visited.has(after))throw Error("Facebookのページ一覧を最後まで取得できませんでした。");
        visited.add(after);
        pages=await get(fields,after);
      }
    }catch(err){lastError=err;}
    if(!candidates.length){
      try{
        const get=fields=>query(invoke,"https://graph.facebook.com/v21.0/me?fields="+fields,rawKey);
        let me;
        try{me=await get("instagram_business_account{id,username,followers_count}");}
        catch(error){if(!isMeta100(error))throw error;me=await get("instagram_business_account");}
        pushCandidate(me?.instagram_business_account);
        pushCandidate(me?.connected_instagram_account);
      }catch(err){if(!lastError)lastError=err;}
    }
    if(!candidates.length&&lastError){
      if(isMeta100(lastError))throw snsTargetError("Facebookページの取得段階で拒否されました（Meta 100）。Graph API Explorerで対象アプリを選び、Instagramプロアカウントと紐付いたページを管理できるFacebookユーザーでユーザーアクセストークンを取得してください。");
      throw lastError;
    }
    if(!candidates.length){
      const err=Error("リンクされたInstagramプロアカウントが見つかりません。Facebookページ連携とトークン権限（instagram_basic / pages_show_list / business_management）を確認してください。");
      err.userMessage=err.message;
      throw err;
    }
    if(allLinked){
      const rows=[];
      for(const candidate of candidates){
        try{rows.push(await readFacebookInstagram(invoke,candidate,rawKey));}
        catch{
          rows.push({id:candidate.username||String(candidate.id),ig_user_id:candidate.id?String(candidate.id):undefined,auth_kind:"facebook_login",count:null});
        }
      }
      return {rows,incomplete:Boolean(lastError)};
    }
    let chosen=candidates.find(c=>String(c.id)===account.ig_user_id||rawHint&&(c.username?.toLowerCase()===rawHint.toLowerCase()||String(c.id)===rawHint));
    if(!chosen&&rawHint){
      for(const candidate of candidates){
        if(candidate.username||!candidate.id)continue;
        try{
          const profile=await query(invoke,"https://graph.facebook.com/v21.0/"+encodeURIComponent(candidate.id)+"?fields=username,followers_count",candidate.pageToken||rawKey);
          Object.assign(candidate,profile);
          if(candidate.username?.toLowerCase()===rawHint.toLowerCase()){chosen=candidate;break;}
        }catch(error){if(!isMeta100(error))throw error;}
      }
    }
    if(!chosen&&rawHint&&!/^\d+$/.test(rawHint)&&candidates[0]?.id){
      try{
        const bd=await query(invoke,"https://graph.facebook.com/v21.0/"+encodeURIComponent(candidates[0].id)+"?fields=business_discovery.username("+encodeURIComponent(rawHint)+"){id,username,followers_count}&access_token="+key);
        if(bd?.business_discovery?.username?.toLowerCase()===rawHint.toLowerCase())chosen=bd.business_discovery;
      }catch{}
    }
    if(!chosen&&rawHint)throw snsTargetError("入力したInstagramアカウントを取得できません。プロアカウントIDとトークンの権限を確認してください。");
    if(!chosen&&candidates.length>1)throw snsTargetError("複数のInstagramアカウントが見つかりました。接続するプロアカウントIDを入力してください。");
    if(!chosen)chosen=candidates[0];
    return readFacebookInstagram(invoke,chosen,rawKey,rawHint);
  }
  async function fetchCount(invoke,account){
    if(account.auth_kind==="x_oauth"){
      const json=await query(invoke,"https://api.x.com/2/users/me?user.fields=public_metrics",account.key);
      return numeric(json.data?.public_metrics?.followers_count);
    }
    const id=encodeURIComponent(account.id),key=encodeURIComponent(account.key);
    if(account.platform==="instagram"){
      const ig=await fetchInstagram(invoke,account);
      return ig.count;
    }
    if(account.platform==="youtube"){
      const json=await query(invoke,"https://www.googleapis.com/youtube/v3/channels?part=statistics&id="+id+"&key="+key);
      const stats=json.items?.[0]?.statistics;
      return stats?.hiddenSubscriberCount?null:numeric(stats?.subscriberCount);
    }
    if(account.platform==="x"){
      const url="https://api.x.com/2/users/by/username/"+id+"?user.fields=public_metrics";
      // Older builds stored an already decoded app-only token. Restore the wire form.
      const json=await query(invoke,url,xBearerOnWire(account.key));
      return numeric(json.data?.public_metrics?.followers_count);
    }
    const json=await query(invoke,"https://graph.facebook.com/v21.0/"+id+"?fields=followers_count&access_token="+key);
    return numeric(json.followers_count);
  }
  function channelFilter(input){
    let value=input.trim();
    if(/^https:\/\//i.test(value)){
      const url=new URL(value);
      if(!["youtube.com","www.youtube.com","m.youtube.com"].includes(url.hostname))throw Error("YouTubeのチャンネルURLを入力してください。");
      const [,first,second]=url.pathname.split("/");
      value=decodeURIComponent(first==="channel"?second||"":first||"");
    }
    if(/^UC[A-Za-z0-9_-]{22}$/.test(value))return {id:value};
    if(/^@[^\s/@?#]{1,100}$/u.test(value))return {forHandle:value};
    throw Error("チャンネルの @ハンドル、URL、またはチャンネルIDを入力してください。");
  }
  async function authorize(invoke,platform,identity,rawKey,{existingId,authKind,loginKind,allLinked=false}={}){
    const key=rawKey.trim().replace(/^("|')([^\r\n]*)\1$/,"$2").trim().replace(/^Bearer\s+/i,"");
    if(!key||key.length>4096||/\s/.test(key))throw Error("発行した認証情報を入力してください。");
    if(platform==="youtube"&&/^ya29\./i.test(key))throw Error("Google Cloudの「認証情報」で作成したAPIキーを入力してください。YouTubeの公開登録者数の取得にOAuthアクセストークンは不要です。");
    const account={platform,id:identity.trim(),key};
    if(platform==="x"){
      account.id=account.id.replace(/^@/,"");
      if(account.id&&!/^[A-Za-z0-9_]{1,15}$/.test(account.id))throw Error("Xのユーザー名（@なし15文字以内）を確認してください。");
      if(/^\d+-[A-Za-z0-9]{20,}$/.test(key))throw Error("OAuth 1.0aのAccess Tokenです。アプリの「Bearer Token」を貼り付けるか、ブラウザー認証を選んでください。");
      if(!account.id&&/^AAAA/.test(key))throw Error("アプリ用Bearer Tokenと一緒にXの @ユーザー名 を入力してください。");
      if(account.id)account.auth_kind="x_bearer";
    }
    const youtube=platform==="youtube"?channelFilter(identity):null;
    if(platform==="instagram")account.auth_kind=loginKind==="instagram_login"||loginKind==="facebook_login"?loginKind:instagramAuthKind(key,authKind);
    let count, hidden=false;
    try{
      if(youtube){
        const params=new URLSearchParams({part:"statistics",...youtube,key});
        const json=await query(invoke,"https://www.googleapis.com/youtube/v3/channels?"+params);
        const channel=json.items?.[0];
        if(!channel?.id)throw snsTargetError("YouTubeチャンネルが見つかりません。@ハンドル またはチャンネルIDを確認してください。");
        if(channel?.id)account.id=channel.id;
        hidden=channel?.statistics?.hiddenSubscriberCount===true;
        count=numeric(channel?.statistics?.subscriberCount);
      }else if(platform==="instagram"){
        if(allLinked&&account.auth_kind==="facebook_login"&&!account.id&&!existingId){
          return saveLinkedInstagram(await fetchInstagram(invoke,account,{allLinked:true}),account.key);
        }
        const ig=await fetchInstagram(invoke,account);
        account.id=ig.id;
        account.auth_kind=ig.auth_kind;
        if(ig.ig_user_id)account.ig_user_id=ig.ig_user_id;
        count=ig.count;
      }else if(platform==="x"&&!account.id){
        const json=await query(invoke,"https://api.x.com/2/users/me?user.fields=public_metrics",account.key);
        account.id=json.data?.username||"";
        account.auth_kind="x_oauth";
        count=account.id?numeric(json.data?.public_metrics?.followers_count):null;
      }else count=await fetchCount(invoke,account);
    }
    catch(error){
      if(error?.userMessage)throw Error(error.userMessage);
      if(platform==="youtube")throw Error(youtubeAccessError(error));
      const text=String(error);
      const xError=platform==="x"&&xAccessError(error);
      if(xError){rememberXAccessRestriction(existingId||account.id,xError);throw Error(xError);}
      if(platform==="instagram"){
        const graphCode=text.match(/"code"\s*:\s*(\d+)/)?.[1];
        const subcode=text.match(/"error_subcode"\s*:\s*(\d+)/)?.[1];
        const tag=graphCode?`（Meta ${graphCode}${subcode?" / "+subcode:""}）`:"";
        if(graphCode==="190"){
          if(["463","467"].includes(subcode))throw Error("Instagramトークンは期限切れ、または取り消されています。Metaで新しく発行して貼り付けてください。"+tag);
          throw Error("MetaがInstagramトークンを受け付けませんでした。トークンの発行元を選び、有効なユーザー用トークンを貼り付けてください。"+tag);
        }
        if(graphCode==="10"||graphCode==="200"||/permission/i.test(text)){
          const permissions=account.auth_kind==="instagram_login"?"instagram_business_basic":"instagram_basic・pages_show_list・pages_read_engagement とFacebookページへのアクセス権";
          throw Error("Instagram連携の権限が不足しています。"+permissions+"を確認してください。"+tag);
        }
        if(graphCode==="100"){
          const guidance=account.auth_kind==="instagram_login"?"Instagram Loginを選び、アカウント欄を空欄にして、対象のプロアカウントで発行したトークンを使ってください。":"Facebook Loginを選び、アカウント欄を空欄にして、Instagramプロアカウントと連携したFacebookページへのアクセス権を確認してください。";
          throw Error("MetaがInstagramデータの取得を拒否しました。"+guidance+tag);
        }
        if(/NETWORK_TIMEOUT|timed? ?out|timeout/i.test(text))throw Error("Metaへの接続がタイムアウトしました。時間を置いて再試行してください。");
        if(/NETWORK_CONNECT|error sending request|dns|connect|certificate|tls/i.test(text))throw Error("Metaのサーバーに接続できません。通信・プロキシ・証明書を確認してください（認証の成否は未確認です）。");
        if(graphCode)throw Error("Instagram APIがエラーを返しました。"+tag);
      }
      if(/expired/i.test(text))throw Error("アクセストークンの有効期限が切れています。再発行してください。");
      const code=text.match(/\bHTTP (\d{3})/)?.[1];
      if(code==="400"||code==="401")throw Error("認証情報またはアカウントを確認してください。");
      if(code==="402"||code==="403")throw Error("開発者コンソールでAPIの利用権限と割り当てを確認してください。");
      if(code==="429")throw Error("APIの利用上限に達しました。時間を置いて再試行してください。");
      throw Error(meta[platform].label+"に接続できませんでした。アカウントと接続を確認してください。");
    }
    if(count===null&&!hidden)throw Error("対象のアカウントから数値を取得できませんでした。");
    storeAccount(account, count, hidden, existingId);
    return count;
  }
  function saveLinkedInstagram({rows,incomplete},key){
    const list=accounts();
    const metrics=read(metricsKey,{});
    const now=new Date().toISOString();
    let added=0,unavailable=0;
    for(const row of rows){
      const existing=list.find(item=>item.platform==="instagram"&&
        ((row.ig_user_id&&String(item.ig_user_id)===row.ig_user_id)||String(item.id).toLowerCase()===row.id.toLowerCase()));
      if(existing)continue;
      const account={platform:"instagram",id:row.id,auth_kind:row.auth_kind,ig_user_id:row.ig_user_id,key};
      list.push(account);
      added++;
      if(row.count===null)unavailable++;
      metrics[token(account)]={count:row.count,updatedAt:row.count===null?null:now,error:row.count===null?"フォロワー数を取得できませんでした。更新で再試行できます。":null};
    }
    if(added){
      localStorage.setItem(metricsKey,JSON.stringify(metrics));
      localStorage.setItem(accountsKey,JSON.stringify(list));
    }
    return {added,existing:rows.length-added,unavailable,incomplete};
  }
  async function importLinkedInstagram(invoke,id){
    const account=accounts("instagram").find(row=>row.id===id);
    if(!account?.key||account.auth_kind!=="facebook_login"||requiresAuth(account)){
      throw Error("Facebook Loginの連携を更新してください。");
    }
    return authorize(invoke,"instagram","",account.key,{loginKind:"facebook_login",allLinked:true});
  }
  function storeAccount(account,count,hidden,existingId){
    const {platform}=account, list=accounts();
    const index=list.findIndex(item=>item.platform===platform&&(existingId===item.id||
      (platform==="x"?xHandle(item.id)===xHandle(account.id):platform==="instagram"?item.id.toLowerCase()===account.id.toLowerCase():item.id===account.id)));
    const oldAccount=list[index];
    if(index>=0)list[index]=account;
    else list.push(account);
    const metrics=read(metricsKey,{});
    if(oldAccount&&token(oldAccount)!==token(account))delete metrics[token(oldAccount)];
    metrics[token(account)]={count:hidden?null:count,updatedAt:new Date().toISOString(),error:hidden?"登録者数は非公開です":null};
    localStorage.setItem(metricsKey,JSON.stringify(metrics));
    localStorage.setItem(accountsKey,JSON.stringify(list));
  }
  function withXTokens(account,tokens){
    return {...account,key:tokens.access_token,refresh_token:tokens.refresh_token||account.refresh_token,
      expires_at_ms:Date.now()+tokens.expires_in*1000,requires_reauth:false};
  }
  const readPendingX=()=>read(pendingXKey,null);
  const pendingXStatus=()=>readPendingX()?.message||"";
  const clearPendingX=()=>localStorage.removeItem(pendingXKey);
  function completeXAuthorization(account,username,followers,existingId){
    if(existingId&&xHandle(existingId)!==xHandle(username)){
      throw Error("ブラウザーで別のXアカウントを認可しました。更新するアカウントで認可してください。");
    }
    storeAccount({...account,id:username},numeric(followers),false,existingId);
  }
  async function authorizeX(invoke,clientId,{state,verifier,challenge},isActive,existingId){
    let result;
    try{result=await invoke("connect_x_oauth",{clientId,state,verifier,challenge});}
    catch(error){const message=xAccessError(error);if(message){rememberXAccessRestriction(existingId,message);throw Error(message);}throw error;}
    if(!isActive())return;
    const account=withXTokens({platform:"x",auth_kind:"x_oauth",client_id:clientId},result.tokens);
    if(!result.username){
      const message=xAccessError(result.profile_error)||"Xのプロフィールを取得できませんでした。";
      localStorage.setItem(pendingXKey,JSON.stringify({account,existingId,message}));
      rememberXAccessRestriction(existingId,message);
      return;
    }
    completeXAuthorization(account,result.username,result.followers,existingId);
    clearPendingX();
  }
  async function retryPendingX(invoke){
    let pending=readPendingX();
    if(!pending)return;
    let {account,existingId}=pending;
    const unchanged=()=>readPendingX()?.account?.key===account.key;
    try{
      if(account.expires_at_ms<=Date.now()){
        if(!account.refresh_token){clearPendingX();throw Error("保存したXの認可が期限切れです。ブラウザーで再認証してください。");}
        const tokens=await invoke("refresh_x_oauth",{clientId:account.client_id,refreshToken:account.refresh_token});
        if(!unchanged())return;
        account=withXTokens(account,tokens);
        pending={...pending,account};
        localStorage.setItem(pendingXKey,JSON.stringify(pending));
      }
      const profile=await query(invoke,"https://api.x.com/2/users/me?user.fields=public_metrics",account.key);
      if(!unchanged())return;
      const username=profile.data?.username;
      if(!/^[A-Za-z0-9_]{1,15}$/.test(username||""))throw Error("Xのユーザー名を確認できませんでした。");
      if(existingId&&xHandle(existingId)!==xHandle(username))clearPendingX();
      completeXAuthorization(account,username,profile.data?.public_metrics?.followers_count,existingId);
      clearPendingX();
    }catch(error){
      if(!unchanged())throw error;
      const message=xAccessError(error)||"Xのプロフィールを取得できませんでした。";
      if(String(error).includes("X_REFRESH_REVOKED"))clearPendingX();
      else localStorage.setItem(pendingXKey,JSON.stringify({...pending,message}));
      throw Error(message);
    }
  }
  async function renewX(invoke,account,force=false){
    const renew=async()=>{
      const list=accounts(), index=list.findIndex(item=>item.platform==="x"&&item.id===account.id);
      const current=list[index];
      if(!current||!canRenewX(current)||requiresAuth(current))return current;
      if(current.key!==account.key||(!force&&current.key&&current.expires_at_ms-Date.now()>60000))return current;
      const result=await invoke("refresh_x_oauth",{clientId:current.client_id,refreshToken:current.refresh_token});
      const updated=withXTokens(current,result);
      const latest=accounts(), live=latest.findIndex(item=>item.platform==="x"&&item.id===current.id&&item.key===current.key);
      if(live<0)return latest.find(item=>item.platform==="x"&&item.id===current.id);
      latest[live]=updated;
      localStorage.setItem(accountsKey,JSON.stringify(latest));
      return updated;
    };
    const locks=globalThis.navigator?.locks;
    return locks?locks.request("dualdock-x-oauth-refresh",renew):renew();
  }
  function disconnect(platform,id){
    const list=accounts().filter(account=>account.platform!==platform||account.id!==id);
    const metrics=read(metricsKey,{});
    delete metrics[token({platform,id})];
    localStorage.setItem(metricsKey,JSON.stringify(metrics));
    localStorage.setItem(accountsKey,JSON.stringify(list));
  }
  async function refresh(invoke,platform="all"){
    if(platform==="all"||platform==="x"){
      const saved=accounts();
      let migrated=false;
      const updated=saved.map(account=>{
        if(account.platform!=="x"||account.auth_kind!=="x_bearer"||!account.key)return account;
        const key=xBearerOnWire(account.key);
        if(key===account.key)return account;
        migrated=true;
        return {...account,key,requires_reauth:false};
      });
      if(migrated)localStorage.setItem(accountsKey,JSON.stringify(updated));
    }
    for(const listed of accounts(platform)){
      let account=listed;
      if(requiresAuth(account))continue;
      let state;
      try{
        const renewed=canRenewX(account)&&(!account.key||account.expires_at_ms-Date.now()<=60000);
        if(renewed){
          account=await renewX(invoke,account);
          if(!account||requiresAuth(account))continue;
        }
        let count;
        try{count=await fetchCount(invoke,account);}
        catch(error){
          if(renewed||!canRenewX(account)||!/\bHTTP 401\b/.test(String(error)))throw error;
          account=await renewX(invoke,account,true);
          if(!account||requiresAuth(account))continue;
          count=await fetchCount(invoke,account);
        }
        state=count===null?{error:"数値が公開されていません"}:{count,updatedAt:new Date().toISOString(),error:null};
      }catch(error){
        const message=account.platform==="youtube"?youtubeAccessError(error):account.platform==="x"?xAccessError(error):null;
        const expiredInstagram=account.platform==="instagram"&&instagramExpired(error);
        state={error:expiredInstagram?"保存済みのInstagramトークンが失効しています。「認証を更新」から有効なトークンを入力してください。":message||"取得できません。接続または認証を確認してください。"};
        if(expiredInstagram||account.platform==="x"&&/\bHTTP 401\b|X_REFRESH_REVOKED/.test(String(error))){
          const list=accounts();
          const index=list.findIndex(row=>row.platform===account.platform&&row.id===account.id&&row.key===account.key);
          if(index>=0){list[index]={...list[index],requires_reauth:true};localStorage.setItem(accountsKey,JSON.stringify(list));}
        }
      }
      if(!accounts(account.platform).some(current=>current.id===account.id&&current.key===account.key))continue;
      const cache=read(metricsKey,{});
      const key=token(account);
      cache[key]={...cache[key],...state};
      localStorage.setItem(metricsKey,JSON.stringify(cache));
    }
    return snapshot(platform);
  }
  return {meta,accountsKey,metricsKey,accounts,snapshot,refresh,authorize,authorizeX,pendingXStatus,clearPendingX,retryPendingX,disconnect,importLinkedInstagram};
})();
