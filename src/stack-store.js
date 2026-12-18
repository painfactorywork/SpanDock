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

  function remove(storage,key,member){
    const members=read(storage,key);
    const remaining=members.filter(item=>item?.kind!==member.kind||item.id!==member.id);
    if(remaining.length===members.length)return false;
    storage.setItem(key,JSON.stringify(remaining));
    return true;
  }

  const sharedDefaults=["spandock.stack.shared-default.v2","spandock.stack.shared-default.v1"];

  function membersKey(storage,key,isDefault){
    if(isDefault && storage.getItem(key)===null && !storage.getItem(key+".name")?.trim()){
      const shared=sharedDefaults.find(previous=>storage.getItem(previous)!==null);
      if(shared)storage.setItem(key,JSON.stringify(read(storage,shared)));
    }
    return key;
  }

  function rename(storage,key,name,isDefault){
    membersKey(storage,key,isDefault);
    storage.setItem(key+".name",name);
  }

  const stackStore={read,append,remove,membersKey,rename};
  if(typeof module==="object"&&module.exports)module.exports=stackStore;
  else root.DDStackStore=stackStore;
})(globalThis);
