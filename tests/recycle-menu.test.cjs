const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
test('recycle widget opens its menu by mouse and keyboard, never directly deletes',async()=>{
  const tiles=[],calls=[];
  const element=()=>({handlers:{},dataset:{},append(){},setAttribute(){},addEventListener(name,fn){this.handlers[name]=fn;}});
  const window={addEventListener(){},DD_CATALOG:[{id:'x-recycle-bin',name:'Recycle Bin',title:'ゴミ箱',status:'extra',type:'native'}]};
  const document={getElementById:()=>({append(tile){tiles.push(tile);}}),createElement:element};
  const context=vm.createContext({window,document,alert:assert.fail,console,Intl,Date});
  for(const script of ['catalog-widgets.js','extras.js']){
    vm.runInContext(fs.readFileSync(require.resolve('../src/'+script),'utf8'),context);
  }
  window.installExtras({invoke:async(name)=>{calls.push(name);},scheduleWidget(){},widgetEnabled:()=>false,initialSettings:{enabled_extras:['x-recycle-bin']},secondaryDisplay:false});
  const tile=tiles[0];
  await tile.handlers.click();
  let prevented=0,stopped=0;
  tile.handlers.contextmenu({preventDefault(){prevented++;},stopPropagation(){stopped++;}});
  tile.handlers.keydown({key:'Enter',preventDefault(){prevented++;}});
  tile.handlers.keydown({key:' ',preventDefault(){prevented++;}});
  tile.handlers.keydown({key:'Escape',preventDefault:assert.fail});
  assert.deepEqual(calls,Array(4).fill('open_recycle_menu'));
  assert.equal(prevented,3);assert.equal(stopped,1);assert.equal(tile.tabIndex,0);
});
