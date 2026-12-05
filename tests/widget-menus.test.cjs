const {test}=require('node:test');const assert=require('node:assert/strict');const vm=require('node:vm');const fs=require('node:fs');
test('menu dispatches only the selected action and ignores stale selections',async()=>{
 let listener,entries,chosen=0,other=0;
 const window={__TAURI__:{event:{listen:async(name,fn)=>{listener=fn;}}}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../src/widget-menus.js'),'utf8'),{window,alert:assert.fail});
 const menus=window.installWidgetMenus(async(name,args)=>{assert.equal(name,'open_widget_menu');entries=args.items;});
 await menus.show([['更新',()=>chosen++],['編集',()=>other++]]);
 const first=entries[0].id;listener({payload:first});await new Promise(setImmediate);
 assert.equal(chosen,1);assert.equal(other,0);
 listener({payload:first});await new Promise(setImmediate);assert.equal(chosen,1);
 await menus.show([['新しい操作',()=>other++]]);listener({payload:first});await new Promise(setImmediate);assert.equal(other,0);
});

test('blank launcher space bubbles to the dock context menu while app icons are handled',async()=>{
 const listeners={},calls=[];
 const window={__TAURI__:{event:{listen:async()=>{}}}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../src/widget-menus.js'),'utf8'),{window,alert:assert.fail});
 const menus=window.installWidgetMenus(async(name)=>calls.push(name));
 const tile={setAttribute(){},addEventListener:(name,fn)=>listeners[name]=fn};
 menus.bind(tile,()=>[['アプリ操作',()=>{}]],{left:false,context:event=>!!event.target.closest('.app')});
 const open=onIcon=>{
  const event={type:'contextmenu',target:{closest:selector=>selector==='.app'&&onIcon},
   preventDefault(){this.prevented=true;},stopImmediatePropagation(){this.stopped=true;}};
  listeners.contextmenu(event);
  return event;
 };
 assert.equal(open(false).stopped,undefined);
 assert.equal(open(true).stopped,true);
 await new Promise(setImmediate);
 assert.deepEqual(calls,['open_widget_menu']);
});
