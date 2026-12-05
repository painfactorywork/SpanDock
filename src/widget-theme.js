"use strict";
window.DDWidgetTheme = (()=>{
  function apply(settings, popup=false) {
    const theme = settings.widget_surface;
    const followsDock = !theme || theme === "match";
    const surface = followsDock ? settings.surface || "black" : theme;
    const opacity = Math.max(0,Math.min(100,settings.widget_opacity ?? 25));
    const body = document.body;
    body.dataset.widgetSurface = surface;
    body.style.setProperty("--widget-opacity",opacity+"%");
    if (popup) {
      body.dataset.widgetPopup = "";
      body.classList.toggle("light",followsDock ? settings.theme === "light" : ["white","frost"].includes(surface));
    } else {
      body.classList.toggle("widget-surface-opaque",opacity >= 70);
    }
  }
  return {apply,popup:settings=>apply(settings,true)};
})();
