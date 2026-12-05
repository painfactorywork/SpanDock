use std::sync::{Mutex,OnceLock};
use windows::{core::{w,BOOL},Win32::{Foundation::{COLORREF,HINSTANCE,HWND,LPARAM,LRESULT,POINT,RECT,WPARAM},Graphics::{Dwm::*,Gdi::*},System::LibraryLoader::GetModuleHandleW,UI::WindowsAndMessaging::*}};
use crate::{app_windows::{self,AppWindow}, dock_region, Settings};
#[derive(Default)]
struct Model {windows:Vec<AppWindow>,start:usize,cell:i32,height:i32,anchor:RECT,position:RECT,thumbs:Vec<isize>}
static MODEL:OnceLock<Mutex<Model>>=OnceLock::new();
static HOST:OnceLock<isize>=OnceLock::new();
const UPDATE:u32=WM_APP+20;
const HIDE:u32=WM_APP+21;
fn model()->&'static Mutex<Model>{MODEL.get_or_init(||Mutex::new(Model::default()))}
fn test_trace(message:&str){if std::env::args().any(|a|a=="--preview-test"){use std::io::Write;if let Ok(path)=std::env::current_exe(){if let Some(dir)=path.parent(){if let Ok(mut file)=std::fs::OpenOptions::new().create(true).append(true).open(dir.join("preview-test-status.log")){let _=writeln!(file,"{message}");}}}}}
unsafe fn hide(hwnd:HWND){let _=ShowWindow(hwnd,SW_HIDE);let _=KillTimer(Some(hwnd),1);let mut m=model().lock().unwrap();for thumbnail in m.thumbs.drain(..){let _=DwmUnregisterThumbnail(thumbnail);}}
unsafe fn update(hwnd:HWND){
 let mut m=model().lock().unwrap();for thumbnail in m.thumbs.drain(..){let _=DwmUnregisterThumbnail(thumbnail);}
 let count=m.windows.len().min(4);let rect=m.position;let cell=m.cell;let height=m.height;
 let windows:Vec<_>=m.windows.iter().skip(m.start).take(4).cloned().collect();
 drop(m);
 let _=SetWindowPos(hwnd,Some(HWND_TOPMOST),rect.left,rect.top,cell*count as i32+16,height,SWP_NOACTIVATE);
 let mut m=model().lock().unwrap();
 for (i,window)in windows.iter().enumerate(){if let Ok(thumbnail)=DwmRegisterThumbnail(hwnd,HWND(window.id as _)){
  let source=DwmQueryThumbnailSourceSize(thumbnail).unwrap_or_default();
  let available=RECT{left:12+i as i32*cell,top:34,right:4+(i as i32+1)*cell,bottom:height-26};
  let ratio=if source.cx>0&&source.cy>0{((available.right-available.left)as f64/source.cx as f64).min((available.bottom-available.top)as f64/source.cy as f64)}else{1.0};
  let width=(source.cx as f64*ratio)as i32;let h=(source.cy as f64*ratio)as i32;
  let left=available.left+(available.right-available.left-width)/2;let top=available.top+(available.bottom-available.top-h)/2;
  let properties=DWM_THUMBNAIL_PROPERTIES{dwFlags:DWM_TNP_RECTDESTINATION|DWM_TNP_VISIBLE|DWM_TNP_OPACITY|DWM_TNP_SOURCECLIENTAREAONLY,rcDestination:RECT{left,top,right:left+width,bottom:top+h},opacity:255,fVisible:BOOL(1),fSourceClientAreaOnly:BOOL(1),..Default::default()};
  if DwmUpdateThumbnailProperties(thumbnail,&properties).is_ok(){m.thumbs.push(thumbnail);}else{let _=DwmUnregisterThumbnail(thumbnail);}
 }}
 let thumbnails=m.thumbs.len();drop(m);let _=InvalidateRect(Some(hwnd),None,true);let _=ShowWindow(hwnd,SW_SHOWNOACTIVATE);let _=SetTimer(Some(hwnd),1,200,None);test_trace(&format!("shown: visible={}, thumbnails={}",IsWindowVisible(hwnd).as_bool(),thumbnails));
}
unsafe extern "system" fn procedure(hwnd:HWND,message:u32,w:WPARAM,l:LPARAM)->LRESULT{
 match message {
  UPDATE=>{update(hwnd);LRESULT(0)}
  HIDE=>{let mut cursor=POINT::default();let _=GetCursorPos(&mut cursor);let mut rect=RECT::default();let _=GetWindowRect(hwnd,&mut rect);if !PtInRect(&rect,cursor).as_bool(){hide(hwnd);}LRESULT(0)}
  WM_TIMER=>{let mut cursor=POINT::default();let _=GetCursorPos(&mut cursor);let mut rect=RECT::default();let _=GetWindowRect(hwnd,&mut rect);let anchor=model().lock().unwrap().anchor;if !PtInRect(&rect,cursor).as_bool()&&!PtInRect(&anchor,cursor).as_bool(){hide(hwnd);}LRESULT(0)}
  WM_MOUSEWHEEL=>{let delta=((w.0>>16)as u16)as i16;{let mut m=model().lock().unwrap();let max=m.windows.len().saturating_sub(4);m.start=if delta<0{(m.start+1).min(max)}else{m.start.saturating_sub(1)};}update(hwnd);LRESULT(0)}
  WM_LBUTTONUP=>{let x=(l.0 as u16)as i16 as i32;let id={let m=model().lock().unwrap();let index=((x-8).max(0)/m.cell)as usize+m.start;m.windows.get(index).map(|window|window.id)};hide(hwnd);if let Some(id)=id{let _=app_windows::activate(id);}LRESULT(0)}
  WM_MOUSEACTIVATE=>LRESULT(MA_NOACTIVATE as isize),
  WM_PAINT=>{let mut ps=PAINTSTRUCT::default();let dc=BeginPaint(hwnd,&mut ps);let mut rect=RECT::default();let _=GetClientRect(hwnd,&mut rect);let brush=CreateSolidBrush(COLORREF(0x00262120));FillRect(dc,&rect,brush);let _=DeleteObject(brush.into());SetBkMode(dc,TRANSPARENT);SetTextColor(dc,COLORREF(0x00eeeeee));let font=SelectObject(dc,GetStockObject(DEFAULT_GUI_FONT));
   let m=model().lock().unwrap();for(i,window)in m.windows.iter().skip(m.start).take(4).enumerate(){let mut title:Vec<u16>=window.title.encode_utf16().collect();let mut title_rect=RECT{left:12+i as i32*m.cell,top:8,right:(i as i32+1)*m.cell, bottom:30};DrawTextW(dc,&mut title,&mut title_rect,DT_SINGLELINE|DT_END_ELLIPSIS|DT_VCENTER);}
   if m.windows.len()>4{let mut footer:Vec<u16>=format!("{}–{} / {}  • ホイールで切替",m.start+1,(m.start+4).min(m.windows.len()),m.windows.len()).encode_utf16().collect();let mut footer_rect=RECT{left:12,top:m.height-23,right:rect.right-8,bottom:m.height-3};DrawTextW(dc,&mut footer,&mut footer_rect,DT_SINGLELINE);}
   SelectObject(dc,font);let _=EndPaint(hwnd,&ps);LRESULT(0)}
  WM_CLOSE=>{hide(hwnd);LRESULT(0)}
  _=>DefWindowProcW(hwnd,message,w,l)
 }
}
fn host()->isize{*HOST.get_or_init(||{let(tx,rx)=std::sync::mpsc::channel();std::thread::spawn(move||unsafe{
 let module=GetModuleHandleW(None).unwrap_or_default();let instance=HINSTANCE(module.0);
 let class=WNDCLASSW{lpfnWndProc:Some(procedure),hInstance:instance,lpszClassName:w!("DualDockPreviewHost"),hCursor:LoadCursorW(None,IDC_ARROW).unwrap_or_default(),..Default::default()};
 if RegisterClassW(&class)==0{let _=tx.send(0);return;}
 let Ok(hwnd)=CreateWindowExW(WS_EX_TOOLWINDOW|WS_EX_TOPMOST|WS_EX_NOACTIVATE,w!("DualDockPreviewHost"),w!("DualDock ウィンドウ"),WS_POPUP|WS_BORDER,0,0,240,180,None,None,Some(instance),None)else{let _=tx.send(0);return;};
 let _=tx.send(hwnd.0 as isize);let mut message=MSG::default();while GetMessageW(&mut message,None,0,0).0>0{let _=TranslateMessage(&message);DispatchMessageW(&message);}
 });rx.recv().unwrap_or(0)})}
#[derive(serde::Deserialize)]
pub struct PreviewAnchor {
    left: f64,
    top: f64,
    right: f64,
    bottom: f64,
}

fn preview_position(icon: RECT, screen: RECT, width: i32, height: i32, gap: i32, dock_at_top: bool) -> RECT {
    let center = icon.left + (icon.right - icon.left) / 2;
    let x = (center - width / 2).clamp(screen.left, (screen.right - width).max(screen.left));
    let preferred = if dock_at_top { icon.bottom + gap } else { icon.top - height - gap };
    let y = preferred.clamp(screen.top, (screen.bottom - height).max(screen.top));
    RECT { left: x, top: y, right: x + width, bottom: y + height }
}

#[tauri::command]
pub async fn show_app_previews(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Mutex<Settings>>,
    ids: Vec<isize>,
    anchor: Option<PreviewAnchor>,
) -> Result<(), String> {
 test_trace("preview requested");
 let available=app_windows::snapshot();let selected:Vec<_>=ids.iter().filter_map(|id|available.iter().find(|w|w.id==*id).cloned()).collect();if selected.is_empty(){return Ok(());}
 let monitor=window.current_monitor().map_err(|e|e.to_string())?.ok_or("画面を取得できません")?;
 let scale=window.scale_factor().map_err(|e|e.to_string())?;
 let origin=window.inner_position().map_err(|e|e.to_string())?;
 let size=window.inner_size().map_err(|e|e.to_string())?;
 let (dock_at_top,idle_height) = {
     let cfg=state.lock().map_err(|e|e.to_string())?;
     (cfg.edge=="top",dock_region::idle_height(&cfg))
 };
 let pixels=|value: f64| (value*scale).round() as i32;
 let screen=RECT {
     left: monitor.position().x,
     top: monitor.position().y,
     right: monitor.position().x + monitor.size().width as i32,
     bottom: monitor.position().y + monitor.size().height as i32,
 };
 let viewport_width=size.width as i32;
 let viewport_height=size.height as i32;
 let icon=anchor.filter(|rect| {
     [rect.left,rect.top,rect.right,rect.bottom].into_iter().all(f64::is_finite)
         && rect.left<rect.right && rect.top<rect.bottom
 }).map(|rect| RECT {
     left: origin.x+pixels(rect.left).clamp(0,viewport_width),
     right: origin.x+pixels(rect.right).clamp(0,viewport_width),
     top: origin.y+pixels(rect.top).clamp(0,viewport_height),
     bottom: origin.y+pixels(rect.bottom).clamp(0,viewport_height),
 }).filter(|rect| rect.left<rect.right && rect.top<rect.bottom);
 let icon=match icon {
     Some(icon)=>icon,
     None=>{
         let x=window.cursor_position().map_err(|e|e.to_string())?.x as i32;
         let idle=pixels(f64::from(idle_height)).min(viewport_height);
         let y=if dock_at_top{origin.y}else{origin.y+viewport_height-idle};
         RECT{left:x,top:y,right:x+1,bottom:y+idle}
     }
 };
 let count=selected.len().min(4) as i32;
 let cell=pixels(220.0).min((screen.right-screen.left-16)/count).max(1);
 let height=pixels(180.0).min(screen.bottom-screen.top).max(1);
 let gap=pixels(8.0);
 let position=preview_position(icon,screen,cell*count+16,height,gap,dock_at_top);
 let hover_area=RECT{
     left: icon.left.min(position.left),
     top: icon.top.min(position.top),
     right: icon.right.max(position.right),
     bottom: icon.bottom.max(position.bottom),
 };
 {
     let mut m=model().lock().unwrap();
     m.windows=selected;
     m.start=0;
     m.cell=cell;
     m.height=height;
     m.position=position;
     m.anchor=hover_area;
 }
 let handle=host();if handle==0{return Err("プレビューを作成できません".into());}unsafe{PostMessageW(Some(HWND(handle as _)),UPDATE,WPARAM(0),LPARAM(0)).map_err(|e|e.to_string())?;}Ok(())
}
#[tauri::command]
pub fn hide_app_previews(){if let Some(handle)=HOST.get(){unsafe{let _=PostMessageW(Some(HWND(*handle as _)),HIDE,WPARAM(0),LPARAM(0));}}}

// A separate, harmless source window for native thumbnail integration checks.
// This avoids previewing private browser or document contents during QA.
pub fn fixture_source(parent:u32){unsafe{
 use windows::Win32::{Foundation::HANDLE,System::Threading::{OpenProcess,WaitForSingleObject,PROCESS_SYNCHRONIZE}};
 unsafe extern "system" fn fixture_proc(hwnd:HWND,message:u32,w:WPARAM,l:LPARAM)->LRESULT{
  match message{
   WM_TIMER=>{let parent=HANDLE(GetWindowLongPtrW(hwnd,GWLP_USERDATA)as _);if parent.is_invalid()||WaitForSingleObject(parent,0).0==0{let _=DestroyWindow(hwnd);}LRESULT(0)}
   WM_DESTROY=>{PostQuitMessage(0);LRESULT(0)}
   WM_PAINT=>{let mut paint=PAINTSTRUCT::default();let dc=BeginPaint(hwnd,&mut paint);let mut rect=RECT::default();let _=GetClientRect(hwnd,&mut rect);let brush=CreateSolidBrush(COLORREF(0x00d8b67a));FillRect(dc,&rect,brush);let _=DeleteObject(brush.into());SetBkMode(dc,TRANSPARENT);SetTextColor(dc,COLORREF(0x00202020));let mut text:Vec<u16>="SpanDock window preview test".encode_utf16().collect();DrawTextW(dc,&mut text,&mut rect,DT_CENTER|DT_VCENTER|DT_SINGLELINE);let _=EndPaint(hwnd,&paint);LRESULT(0)}
   _=>DefWindowProcW(hwnd,message,w,l)
  }
 }
 let module=GetModuleHandleW(None).unwrap_or_default();let instance=HINSTANCE(module.0);let class=WNDCLASSW{lpfnWndProc:Some(fixture_proc),hInstance:instance,lpszClassName:w!("DualDockPreviewFixture"),..Default::default()};RegisterClassW(&class);
 let Ok(window)=CreateWindowExW(WINDOW_EX_STYLE(0),w!("DualDockPreviewFixture"),w!("DualDock Preview Test"),WS_OVERLAPPEDWINDOW,200,160,640,400,None,None,Some(instance),None)else{return;};
 let handle=OpenProcess(PROCESS_SYNCHRONIZE,false,parent).unwrap_or_default();SetWindowLongPtrW(window,GWLP_USERDATA,handle.0 as isize);let _=SetTimer(Some(window),1,1000,None);let _=ShowWindow(window,SW_SHOW);
 let mut message=MSG::default();while GetMessageW(&mut message,None,0,0).0>0{let _=TranslateMessage(&message);DispatchMessageW(&message);}if !handle.is_invalid(){let _=windows::Win32::Foundation::CloseHandle(handle);}
}}

