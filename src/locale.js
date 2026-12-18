"use strict";
(() => {
  const messages = {
  "表示言語": [
    "Display language",
    "显示语言",
    "顯示語言",
    "표시 언어",
    "Langue d’affichage",
    "Язык интерфейса",
    "Anzeigesprache",
    "Idioma de visualización",
    "Idioma de exibição"
  ],
  "自動（OSに合わせる）": [
    "System default",
    "跟随系统",
    "跟隨系統",
    "시스템 기본값",
    "Langue du système",
    "Язык системы",
    "Systemsprache",
    "Idioma del sistema",
    "Idioma do sistema"
  ],
  "設定": [
    "Settings",
    "设置",
    "設定",
    "설정",
    "Paramètres",
    "Настройки",
    "Einstellungen",
    "Configuración",
    "Configurações"
  ],
  "SpanDock 設定": [
    "SpanDock settings",
    "SpanDock 设置",
    "SpanDock 設定",
    "SpanDock 설정",
    "Paramètres de SpanDock",
    "Настройки SpanDock",
    "SpanDock-Einstellungen",
    "Configuración de SpanDock",
    "Configurações do SpanDock"
  ],
  "SpanDock メニュー": [
    "SpanDock menu",
    "SpanDock 菜单",
    "SpanDock 選單",
    "SpanDock 메뉴",
    "Menu SpanDock",
    "Меню SpanDock",
    "SpanDock-Menü",
    "Menú de SpanDock",
    "Menu do SpanDock"
  ],
  "メニュー": [
    "Menu",
    "菜单",
    "選單",
    "메뉴",
    "Menu",
    "Меню",
    "Menü",
    "Menú",
    "Menu"
  ],
  "ウィジェット": [
    "Widgets",
    "小组件",
    "小工具",
    "위젯",
    "Widgets",
    "Виджеты",
    "Widgets",
    "Widgets",
    "Widgets"
  ],
  "外観": [
    "Appearance",
    "外观",
    "外觀",
    "모양",
    "Apparence",
    "Оформление",
    "Darstellung",
    "Apariencia",
    "Aparência"
  ],
  "配置": [
    "Layout",
    "布局",
    "配置",
    "배치",
    "Disposition",
    "Расположение",
    "Anordnung",
    "Distribución",
    "Disposição"
  ],
  "一般": [
    "General",
    "常规",
    "一般",
    "일반",
    "Général",
    "Общие",
    "Allgemein",
    "General",
    "Geral"
  ],
  "閉じる": [
    "Close",
    "关闭",
    "關閉",
    "닫기",
    "Fermer",
    "Закрыть",
    "Schließen",
    "Cerrar",
    "Fechar"
  ],
  "メニューを閉じる": [
    "Close menu",
    "关闭菜单",
    "關閉選單",
    "메뉴 닫기",
    "Fermer le menu",
    "Закрыть меню",
    "Menü schließen",
    "Cerrar menú",
    "Fechar menu"
  ],
  "設定メニュー": [
    "Settings menu",
    "设置菜单",
    "設定選單",
    "설정 메뉴",
    "Menu des paramètres",
    "Меню настроек",
    "Einstellungsmenü",
    "Menú de configuración",
    "Menu de configurações"
  ],
  "サイズと位置": [
    "Size and position",
    "大小和位置",
    "大小與位置",
    "크기 및 위치",
    "Taille et position",
    "Размер и положение",
    "Größe und Position",
    "Tamaño y posición",
    "Tamanho e posição"
  ],
  "表示と並び順": [
    "Visibility and order",
    "显示与排序",
    "顯示與排序",
    "표시 및 순서",
    "Visibilité et ordre",
    "Видимость и порядок",
    "Sichtbarkeit und Reihenfolge",
    "Visibilidad y orden",
    "Visibilidade e ordem"
  ],
  "表示する項目と並び順": [
    "Visible items and order",
    "显示项目及顺序",
    "顯示項目及順序",
    "표시 항목 및 순서",
    "Éléments visibles et ordre",
    "Видимые элементы и порядок",
    "Sichtbare Elemente und Reihenfolge",
    "Elementos visibles y orden",
    "Itens visíveis e ordem"
  ],
  "テーマと時計": [
    "Theme and clock",
    "主题和时钟",
    "主題與時鐘",
    "테마 및 시계",
    "Thème et horloge",
    "Тема и часы",
    "Design und Uhr",
    "Tema y reloj",
    "Tema e relógio"
  ],
  "テーマ・カラー・時計": [
    "Theme, colors and clock",
    "主题、颜色和时钟",
    "主題、色彩與時鐘",
    "테마, 색상 및 시계",
    "Thème, couleurs et horloge",
    "Тема, цвета и часы",
    "Design, Farben und Uhr",
    "Tema, colores y reloj",
    "Tema, cores e relógio"
  ],
  "高さ・幅・配置": [
    "Height, width and layout",
    "高度、宽度和布局",
    "高度、寬度與配置",
    "높이, 너비 및 배치",
    "Hauteur, largeur et disposition",
    "Высота, ширина и расположение",
    "Höhe, Breite und Anordnung",
    "Altura, anchura y distribución",
    "Altura, largura e disposição"
  ],
  "高さ・幅・画面の上端／下端": [
    "Dimensions and screen edge",
    "尺寸和屏幕边缘",
    "尺寸與螢幕邊緣",
    "크기 및 화면 가장자리",
    "Dimensions et bord de l’écran",
    "Размеры и край экрана",
    "Abmessungen und Bildschirmrand",
    "Dimensiones y borde de pantalla",
    "Dimensões e borda da tela"
  ],
  "自動起動・再読み込み": [
    "Startup and reload",
    "自动启动和重新加载",
    "自動啟動與重新載入",
    "자동 시작 및 새로 고침",
    "Démarrage et rechargement",
    "Автозапуск и перезагрузка",
    "Autostart und Neuladen",
    "Inicio y recarga",
    "Inicialização e recarga"
  ],
  "設定を検索": [
    "Search settings",
    "搜索设置",
    "搜尋設定",
    "설정 검색",
    "Rechercher un paramètre",
    "Поиск настроек",
    "Einstellungen durchsuchen",
    "Buscar ajustes",
    "Buscar configurações"
  ],
  "名前から設定項目を開く": [
    "Find settings by name",
    "按名称查找设置",
    "依名稱尋找設定",
    "이름으로 설정 찾기",
    "Rechercher par nom",
    "Найти настройку по названию",
    "Einstellungen nach Namen suchen",
    "Buscar ajustes por nombre",
    "Buscar configurações pelo nome"
  ],
  "ここにウィジェットを追加": [
    "Add widget here",
    "在此添加小组件",
    "在此新增小工具",
    "여기에 위젯 추가",
    "Ajouter un widget ici",
    "Добавить виджет сюда",
    "Widget hier hinzufügen",
    "Añadir widget aquí",
    "Adicionar widget aqui"
  ],
  "ここにアプリアイコンを追加": [
    "Add app icon here",
    "在此添加应用图标",
    "在此新增應用程式圖示",
    "여기에 앱 아이콘 추가",
    "Ajouter une icône ici",
    "Добавить значок приложения сюда",
    "App-Symbol hier hinzufügen",
    "Añadir icono de aplicación aquí",
    "Adicionar ícone de aplicativo aqui"
  ],
  "ドック内部の間隔": [
    "Dock spacing",
    "程序坞间距",
    "Dock 間距",
    "독 항목 간격",
    "Espacement du dock",
    "Интервал между элементами",
    "Dock-Abstand",
    "Espaciado del dock",
    "Espaçamento do dock"
  ],
  "ドックを切り替え": [
    "Switch dock",
    "切换程序坞",
    "切換 Dock",
    "독 전환",
    "Changer de dock",
    "Переключить панель",
    "Dock wechseln",
    "Cambiar de dock",
    "Alternar dock"
  ],
  "再読み込み": [
    "Reload",
    "重新加载",
    "重新載入",
    "새로 고침",
    "Recharger",
    "Перезагрузить",
    "Neu laden",
    "Recargar",
    "Recarregar"
  ],
  "Windowsタスクバーを表示して終了": [
    "Restore Windows taskbar and quit",
    "恢复 Windows 任务栏并退出",
    "還原 Windows 工作列並結束",
    "Windows 작업 표시줄 복원 후 종료",
    "Rétablir la barre des tâches et quitter",
    "Восстановить панель задач Windows и выйти",
    "Windows-Taskleiste wiederherstellen und beenden",
    "Restaurar la barra de tareas de Windows y salir",
    "Restaurar a barra de tarefas do Windows e sair"
  ],
  "ウィジェットを選ぶ": [
    "Choose widgets",
    "选择小组件",
    "選擇小工具",
    "위젯 선택",
    "Choisir les widgets",
    "Выбрать виджеты",
    "Widgets auswählen",
    "Elegir widgets",
    "Escolher widgets"
  ],
  "ウィジェットを検索…": [
    "Search widgets…",
    "搜索小组件…",
    "搜尋小工具…",
    "위젯 검색…",
    "Rechercher des widgets…",
    "Поиск виджетов…",
    "Widgets suchen…",
    "Buscar widgets…",
    "Buscar widgets…"
  ],
  "高さ": [
    "Height",
    "高度",
    "高度",
    "높이",
    "Hauteur",
    "Высота",
    "Höhe",
    "Altura",
    "Altura"
  ],
  "幅": [
    "Width",
    "宽度",
    "寬度",
    "너비",
    "Largeur",
    "Ширина",
    "Breite",
    "Anchura",
    "Largura"
  ],
  "上": [
    "Top",
    "顶部",
    "頂端",
    "위",
    "En haut",
    "Сверху",
    "Oben",
    "Arriba",
    "Em cima"
  ],
  "下": [
    "Bottom",
    "底部",
    "底端",
    "아래",
    "En bas",
    "Снизу",
    "Unten",
    "Abajo",
    "Embaixo"
  ],
  "左": [
    "Left",
    "左",
    "左",
    "왼쪽",
    "À gauche",
    "Слева",
    "Links",
    "Izquierda",
    "Esquerda"
  ],
  "右": [
    "Right",
    "右",
    "右",
    "오른쪽",
    "À droite",
    "Справа",
    "Rechts",
    "Derecha",
    "Direita"
  ],
  "中央": [
    "Center",
    "居中",
    "置中",
    "가운데",
    "Au centre",
    "По центру",
    "Mitte",
    "Centro",
    "Centro"
  ],
  "自動配置": [
    "Automatic",
    "自动布局",
    "自動配置",
    "자동 배치",
    "Automatique",
    "Автоматически",
    "Automatisch",
    "Automático",
    "Automático"
  ],
  "メイン": [
    "Main display",
    "主屏幕",
    "主螢幕",
    "주 화면",
    "Écran principal",
    "Основной экран",
    "Hauptbildschirm",
    "Pantalla principal",
    "Tela principal"
  ],
  "サブ": [
    "Secondary display",
    "副屏幕",
    "副螢幕",
    "보조 화면",
    "Écran secondaire",
    "Дополнительный экран",
    "Zweitbildschirm",
    "Pantalla secundaria",
    "Tela secundária"
  ],
  "メインとサブ": [
    "Both displays",
    "两个屏幕",
    "兩個螢幕",
    "두 화면 모두",
    "Les deux écrans",
    "Оба экрана",
    "Beide Bildschirme",
    "Ambas pantallas",
    "Ambas as telas"
  ],
  "テーマ": [
    "Theme",
    "主题",
    "主題",
    "테마",
    "Thème",
    "Тема",
    "Design",
    "Tema",
    "Tema"
  ],
  "時計": [
    "Clock",
    "时钟",
    "時鐘",
    "시계",
    "Horloge",
    "Часы",
    "Uhr",
    "Reloj",
    "Relógio"
  ],
  "天気": [
    "Weather",
    "天气",
    "天氣",
    "날씨",
    "Météo",
    "Погода",
    "Wetter",
    "Tiempo",
    "Clima"
  ],
  "音量": [
    "Volume",
    "音量",
    "音量",
    "음량",
    "Volume",
    "Громкость",
    "Lautstärke",
    "Volumen",
    "Volume"
  ],
  "カレンダー": [
    "Calendar",
    "日历",
    "行事曆",
    "달력",
    "Calendrier",
    "Календарь",
    "Kalender",
    "Calendario",
    "Calendário"
  ],
  "通知": [
    "Notifications",
    "通知",
    "通知",
    "알림",
    "Notifications",
    "Уведомления",
    "Benachrichtigungen",
    "Notificaciones",
    "Notificações"
  ],
  "電卓": [
    "Calculator",
    "计算器",
    "計算機",
    "계산기",
    "Calculatrice",
    "Калькулятор",
    "Taschenrechner",
    "Calculadora",
    "Calculadora"
  ],
  "スタック": [
    "Stack",
    "堆栈",
    "堆疊",
    "스택",
    "Pile",
    "Стопка",
    "Stapel",
    "Pila",
    "Pilha"
  ],
  "新しいスタックを追加": [
    "Add new stack",
    "添加新堆栈",
    "新增堆疊",
    "새 스택 추가",
    "Ajouter une pile",
    "Добавить стопку",
    "Neuen Stapel hinzufügen",
    "Añadir una pila",
    "Adicionar pilha"
  ],
  "スタックの名前を変更": [
    "Rename stack",
    "重命名堆栈",
    "重新命名堆疊",
    "스택 이름 변경",
    "Renommer la pile",
    "Переименовать стопку",
    "Stapel umbenennen",
    "Cambiar nombre de la pila",
    "Renomear pilha"
  ],
  "ウィジェットを追加": [
    "Add widgets",
    "添加小组件",
    "新增小工具",
    "위젯 추가",
    "Ajouter des widgets",
    "Добавить виджеты",
    "Widgets hinzufügen",
    "Añadir widgets",
    "Adicionar widgets"
  ],
  "アプリアイコンを追加": [
    "Add app icons",
    "添加应用图标",
    "新增應用程式圖示",
    "앱 아이콘 추가",
    "Ajouter des icônes d’application",
    "Добавить значки приложений",
    "App-Symbole hinzufügen",
    "Añadir iconos de aplicaciones",
    "Adicionar ícones de aplicativos"
  ],
  "メインとサブの両方に表示": [
    "Show on both displays",
    "在两个屏幕上显示",
    "在兩個螢幕上顯示",
    "두 화면에 모두 표시",
    "Afficher sur les deux écrans",
    "Показать на обоих экранах",
    "Auf beiden Bildschirmen anzeigen",
    "Mostrar en ambas pantallas",
    "Mostrar em ambas as telas"
  ],
  "完了": [
    "Done",
    "完成",
    "完成",
    "완료",
    "Terminé",
    "Готово",
    "Fertig",
    "Listo",
    "Concluído"
  ],
  "キャンセル": [
    "Cancel",
    "取消",
    "取消",
    "취소",
    "Annuler",
    "Отмена",
    "Abbrechen",
    "Cancelar",
    "Cancelar"
  ],
  "表示中": [
    "Visible",
    "已显示",
    "已顯示",
    "표시 중",
    "Visible",
    "Отображается",
    "Sichtbar",
    "Visible",
    "Visível"
  ],
  "非表示": [
    "Hidden",
    "隐藏",
    "隱藏",
    "숨김",
    "Masqué",
    "Скрыто",
    "Ausgeblendet",
    "Oculto",
    "Oculto"
  ],
  "追加予定": [
    "Planned",
    "计划中",
    "規劃中",
    "추가 예정",
    "Prévu",
    "Планируется",
    "Geplant",
    "Previsto",
    "Planejado"
  ],
  "すべて": [
    "All",
    "全部",
    "全部",
    "전체",
    "Tout",
    "Все",
    "Alle",
    "Todos",
    "Todos"
  ],
  "保存しました": [
    "Saved",
    "已保存",
    "已儲存",
    "저장됨",
    "Enregistré",
    "Сохранено",
    "Gespeichert",
    "Guardado",
    "Salvo"
  ],
  "言語ファイルを追加": [
    "Add language file",
    "添加语言文件",
    "新增語言檔案",
    "언어 파일 추가",
    "Ajouter un fichier de langue",
    "Добавить языковой файл",
    "Sprachdatei hinzufügen",
    "Añadir archivo de idioma",
    "Adicionar arquivo de idioma"
  ],
  "翻訳テンプレートを保存": [
    "Save translation template",
    "保存翻译模板",
    "儲存翻譯範本",
    "번역 템플릿 저장",
    "Enregistrer le modèle de traduction",
    "Сохранить шаблон перевода",
    "Übersetzungsvorlage speichern",
    "Guardar plantilla de traducción",
    "Salvar modelo de tradução"
  ]
};
  const codes = ["en","zh-Hans","zh-Hant","ko","fr","ru","de","es","pt"];
  const key = "spandock.language";
  const prefix="spandock.language.pack.";
  const packs=new Map();
  const catalog=new Set(Object.keys(messages));
  let code="ja",extra={},generation=0;
  function validPack(pack){
    if(!pack || typeof pack.language!=="string" || typeof pack.name!=="string" || !pack.name.trim() ||
       pack.name.length>100 || !pack.messages || typeof pack.messages!=="object" || Array.isArray(pack.messages))throw Error("Invalid language file");
    const [language]=Intl.getCanonicalLocales(pack.language);
    if(!language || !Object.entries(pack.messages).every(([key,value])=>key && typeof value==="string"))throw Error("Invalid language file");
    return {language,name:pack.name,messages:pack.messages};
  }
  function loadPacks(){
    packs.clear();
    for(let i=0;i<localStorage.length;i++){
      const k=localStorage.key(i);
      if(k?.startsWith(prefix))try{const pack=validPack(JSON.parse(localStorage.getItem(k)));packs.set(pack.language,pack);}catch{}
    }
  }
  function resolve(tag){
    try{
      const loc=new Intl.Locale(tag);
      if(packs.has(loc.baseName))return loc.baseName;
      if(packs.has(loc.language))return loc.language;
      if(loc.language==="zh")return loc.maximize().script==="Hant"?"zh-Hant":"zh-Hans";
      return ["ja",...codes].includes(loc.language)?loc.language:null;
    }catch{return null;}
  }
  function language(){return resolve(localStorage.getItem(key)) || navigator.languages.map(resolve).find(Boolean) || "en";}
  function t(source){
    const custom=packs.get(code)?.messages;
    return (custom && Object.hasOwn(custom,source) && custom[source]) ||
      (Object.hasOwn(messages,source) && messages[source][codes.indexOf(code)]) ||
      (Object.hasOwn(extra,source) && extra[source]) || source;
  }
  loadPacks();code=language();document.documentElement.lang=code;
  window.SpanDockLocale={t,language};
  async function readFile(name){const response=await fetch("locales/"+name+".json");if(!response.ok)throw Error("Language file unavailable");return response.json();}
  document.addEventListener("DOMContentLoaded",async()=>{
    const select=document.getElementById("display-language");
    const status=document.getElementById("language-status");
    const originals=new WeakMap();
    const attrs=["title","aria-label","placeholder"];
    const ignored="script,style,textarea,[contenteditable=true],#lyrics,#track,#artist";
    function translate(node){
      if(node.nodeType===Node.TEXT_NODE){
        if(!node.parentElement || node.parentElement.closest(ignored))return;
        const previous=originals.get(node);
        const original=previous?.out===node.data?previous.original:node.data;
        const value=original.trim(),label=t(value);
        if(label===value && !previous)return;
        const out=original.replace(value,()=>label);
        originals.set(node,{original,out});if(node.data!==out)node.data=out;
      }else if(node.nodeType===Node.ELEMENT_NODE && !node.matches(ignored)){
        const saved=originals.get(node)||{};
        for(const attr of attrs){
          const value=node.getAttribute(attr);if(!value)continue;
          const original=saved[attr]?.out===value?saved[attr].original:value;
          const out=t(original);if(original===out && !saved[attr])continue;
          saved[attr]={original,out};if(value!==out)node.setAttribute(attr,out);
        }
        originals.set(node,saved);
      }
    }
    function tree(root){
      translate(root);
      if(root.nodeType!==Node.ELEMENT_NODE)return;
      const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT|NodeFilter.SHOW_ELEMENT);
      while(walker.nextNode())translate(walker.currentNode);
    }
    const observer=new MutationObserver(records=>{
      for(const r of records){if(r.type==="childList")r.addedNodes.forEach(tree);else translate(r.target);}
    });
    async function apply(){
      const current=++generation;
      code=language();extra={};document.documentElement.lang=code;
      if(codes.includes(code))try{const data=await readFile(code);if(current!==generation)return;extra=data.messages;}catch{}
      if(current!==generation)return;
      if(select){
        for(const opt of [...select.options])if(opt.dataset.imported)opt.remove();
        for(const pack of packs.values())if(![...select.options].some(o=>o.value===pack.language)){
          const option=new Option(pack.name,pack.language);option.dataset.imported="1";select.add(option);
        }
        select.value=localStorage.getItem(key)||"auto";
      }
      tree(document.documentElement);
      window.dispatchEvent(new Event("spandock-language"));
    }
    select?.addEventListener("change",()=>{if(select.value==="auto")localStorage.removeItem(key);else localStorage.setItem(key,select.value);apply();});
    document.getElementById("language-import")?.addEventListener("change",async event=>{
      const file=event.target.files[0];if(!file)return;
      try{
        if(file.size>2000000)throw Error("Language file exceeds 2 MB");
        const pack=validPack(JSON.parse(await file.text()));
        localStorage.setItem(prefix+pack.language,JSON.stringify(pack));localStorage.setItem(key,pack.language);
        loadPacks();await apply();status.textContent=pack.name;
      }catch(error){status.textContent=String(error.message);}
      event.target.value="";
    });
    document.getElementById("language-export")?.addEventListener("click",async()=>{
      try{
        for(const k of await readFile("keys"))catalog.add(k);
        const pack={language:"und",name:"Language name",messages:Object.fromEntries([...catalog].sort().map(k=>[k,""]))};
        const url=URL.createObjectURL(new Blob([JSON.stringify(pack,null,2)],{type:"application/json"}));
        const a=document.createElement("a");a.href=url;a.download="SpanDock-language.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),10000);
      }catch(e){status.textContent=e.message;}
    });
    window.addEventListener("storage",event=>{if(event.key===key || event.key?.startsWith(prefix)){loadPacks();apply();}});
    window.addEventListener("languagechange",apply);
    await apply();
    observer.observe(document.documentElement,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:attrs});
  },{once:true});
})();
