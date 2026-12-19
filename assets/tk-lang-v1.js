/* Tenchikho — idioma do site inteiro (site, News e Painel).
 * Ao salvar um idioma, gravamos o cookie "googtrans" e recarregamos: o Google Website Translator
 * traduz toda a página (inclusive textos que mudam depois). Português = sem tradução. */
(function () {
  'use strict';
  var MAP = { 'Português (Brasil)': 'pt', 'PT-BR': 'pt', English: 'en', EN: 'en', 'Español': 'es', ES: 'es', 'Français': 'fr', FR: 'fr', Deutsch: 'de', DE: 'de', Italiano: 'it', IT: 'it', '日本語': 'ja', JA: 'ja', '한국어': 'ko', KO: 'ko', '中文': 'zh-CN', ZH: 'zh-CN', 'Русский': 'ru', RU: 'ru', 'हिन्दी': 'hi', HI: 'hi' };
  var INCLUDED = 'en,es,fr,de,it,ja,ko,zh-CN,ru,hi';
  function getCookie(n) { var m = document.cookie.match(new RegExp('(?:^|; )' + n + '=([^;]*)')); return m ? decodeURIComponent(m[1]) : ''; }
  function current() { var m = /^\/pt\/([A-Za-z-]+)$/.exec(getCookie('googtrans')); return m ? m[1] : 'pt'; }
  function writeCookie(code) {
    var host = location.hostname, past = 'Thu, 01 Jan 1970 00:00:00 GMT', val = '/pt/' + code, exp = code === 'pt' ? past : 'Fri, 31 Dec 9999 23:59:59 GMT';
    var base = 'googtrans=' + (code === 'pt' ? '' : val) + '; expires=' + exp + '; path=/; SameSite=Lax';
    document.cookie = base;
    if (host.indexOf('.') > 0 && !/^\d+(\.\d+){3}$/.test(host)) document.cookie = base + '; domain=' + host + '; domain=.' + host.replace(/^www\./, '');
    if (host.indexOf('.') > 0 && !/^\d+(\.\d+){3}$/.test(host)) { document.cookie = base.replace('; path=/', '; path=/; domain=.' + host.replace(/^www\./, '')); document.cookie = base.replace('; path=/', '; path=/; domain=' + host); }
  }
  function codeOf(x) { return MAP[x] || (/^[a-z]{2}(-[A-Z]{2})?$/.test(x) ? x : null); }
  window.tkCurrentLang = current;
  // grava o idioma sem recarregar; devolve true se mudou
  window.tkPrepLang = function (x) {
    var code = codeOf(x); if (!code) return false; var prev = current();
    writeCookie(code); try { localStorage.setItem('tk_lang', code); sessionStorage.setItem('tk_lang_synced', '1'); } catch (e) { /* ignora */ }
    return code !== prev;
  };
  window.tkSetLang = function (x) {
    var code = codeOf(x); if (!code) return false;
    writeCookie(code); try { localStorage.setItem('tk_lang', code); sessionStorage.setItem('tk_lang_synced', '1'); } catch (e) { /* ignora */ }
    location.reload(); return true;
  };
  // Sincroniza com o idioma salvo na conta (uma vez por sessão do navegador).
  window.tkSyncLang = function (name) {
    var code = codeOf(name); if (!code || code === current()) return;
    try { if (sessionStorage.getItem('tk_lang_synced')) return; sessionStorage.setItem('tk_lang_synced', '1'); } catch (e) { return; }
    window.tkSetLang(code);
  };
  if (current() === 'pt') return;

  // — idioma ativo ≠ português: carrega o tradutor —
  var css = document.createElement('style');
  css.textContent = '.goog-te-banner-frame,.goog-te-balloon-frame,#goog-gt-tt,.goog-tooltip,iframe.skiptranslate{display:none!important}body{top:0!important}.goog-text-highlight{background:none!important;box-shadow:none!important}#google_translate_element{position:absolute;left:-9999px;top:0;width:1px;height:1px;overflow:hidden}';
  (document.head || document.documentElement).appendChild(css);
  // React/DOM próprio convivem com o tradutor (ele troca nós de texto): evita erros de removeChild/insertBefore.
  var rc = Node.prototype.removeChild; Node.prototype.removeChild = function (c) { if (c && c.parentNode !== this) return c; return rc.apply(this, arguments); };
  var ib = Node.prototype.insertBefore; Node.prototype.insertBefore = function (n, ref) { if (ref && ref.parentNode !== this) return n; return ib.apply(this, arguments); };
  var loaded = false;
  window.tkGoogleInit = function () {
    loaded = true;
    try { new google.translate.TranslateElement({ pageLanguage: 'pt', includedLanguages: INCLUDED, autoDisplay: false }, 'google_translate_element'); } catch (e) { loaded = false; }
  };
  function boot() {
    var box = document.createElement('div'); box.id = 'google_translate_element'; document.body.appendChild(box);
    var s = document.createElement('script'); s.async = true; s.src = 'https://translate.google.com/translate_a/element.js?cb=tkGoogleInit'; document.body.appendChild(s);
    setTimeout(function () {
      if (loaded) return;
      var bar = document.createElement('div'); bar.setAttribute('translate', 'no'); bar.className = 'notranslate';
      bar.style.cssText = 'position:fixed;left:12px;right:12px;bottom:14px;z-index:99999;background:#14082a;color:#fff;border:1px solid #a855f7;border-radius:16px;padding:12px 14px;font:14px system-ui,sans-serif;display:flex;gap:10px;align-items:center;justify-content:space-between';
      bar.innerHTML = '<span>Não foi possível carregar o tradutor agora.</span>';
      var b = document.createElement('button'); b.textContent = 'Voltar ao português'; b.style.cssText = 'background:#7c3aed;color:#fff;border:0;border-radius:999px;padding:8px 14px;font-weight:700'; b.onclick = function () { window.tkSetLang('pt'); };
      bar.appendChild(b); document.body.appendChild(bar);
    }, 10000);
  }
  if (document.body) boot(); else document.addEventListener('DOMContentLoaded', boot);
})();
