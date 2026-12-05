"use strict";

(function(root){
  function read(storage,key){
    try{
      const items=JSON.parse(storage.getItem(key));
      return Array.isArray(items)?items:[];
    }catch{return [];}
  }

  function append(storage,key,member){
    const members=read(storage,key);
    if(members.some(item=>item?.kind===member.kind&&item.id===member.id))return false;
    storage.setItem(key,JSON.stringify([...members,member]));
    return true;
  }

  const sharedDefaultKey="spandock.stack.shared-default.v2";
  const previousSharedKey="spandock.stack.shared-default.v1";

  function legacyStackKeys(storage){
    const keys=Array.from({length:storage.length},(_,index)=>storage.key(index)).sort();
    const stackKeys=storage.getItem(previousSharedKey)!==null?[previousSharedKey]:
      keys.filter(key=>/^spandock\.docks\.v1\.\d+\.stack\.default$/.test(key));
    for(const key of keys.filter(key=>/^spandock\.docks\.v1\.\d+$/.test(key))){
      try{
        const {layouts}=JSON.parse(storage.getItem(key))||{};
        if(!Array.isArray(layouts))continue;
        for(const layout of layouts){
          if(typeof layout?.id==="string"&&layout.id&&layout.id!=="default"){
            stackKeys.push(key+".stack."+layout.id);
          }
        }
      }catch{ /* Ignore invalid saved dock layouts. */ }
    }
    return stackKeys.filter(key=>!storage.getItem(key+".name")?.trim());
  }

  function defaultKey(storage){
    if(storage.getItem(sharedDefaultKey)!==null)return sharedDefaultKey;
    const members=[];
    const known=new Set();
    for(const key of legacyStackKeys(storage)){
      for(const member of read(storage,key)){
        if(!member?.id||(member.kind!=="widget"&&member.kind!=="app"))continue;
        const identity=JSON.stringify([member.kind,member.id]);
        if(known.has(identity))continue;
        known.add(identity);
        members.push(member);
      }
    }
    storage.setItem(sharedDefaultKey,JSON.stringify(members));
    return sharedDefaultKey;
  }

  function membersKey(storage,key,isDefault){
    return isDefault&&!storage.getItem(key+".name")?.trim()?defaultKey(storage):key;
  }

  function rename(storage,key,name,isDefault){
    const source=membersKey(storage,key,isDefault);
    if(source!==key)storage.setItem(key,JSON.stringify(read(storage,source)));
    storage.setItem(key+".name",name);
  }

  const stackStore={read,append,defaultKey,membersKey,rename};
  if(typeof module==="object"&&module.exports)module.exports=stackStore;
  else root.DDStackStore=stackStore;
})(globalThis);
