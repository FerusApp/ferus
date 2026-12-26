/* shared by every page: theme switch, small-screen menu and reveal on scroll */
(function(){
  var doc=document.documentElement, $=function(s,r){return (r||document).querySelector(s)}, $$=function(s,r){return [].slice.call((r||document).querySelectorAll(s))};
  /* theme */
  var tbtn=$('#theme'), tt;
  if(tbtn)tbtn.addEventListener('click',function(){
    var next=doc.getAttribute('data-theme')==='dark'?'light':'dark';
    doc.classList.add('theming'); doc.setAttribute('data-theme',next);
    try{localStorage.setItem('ferus-theme',next)}catch(e){}
    clearTimeout(tt); tt=setTimeout(function(){doc.classList.remove('theming')},800);
  });

  /* small-screen menu: a button beside the theme button and a full-width panel with every page */
  var head=$('.top'), tools=$('.tools');
  if(head&&tools&&!$('#menu')){
    var pages=[['/app/chat','Open the app','Ask, make, earn'],['/use','Use','Chat, compare, pictures, voice'],['/make','Make','Your own AI, no code'],['/earn','Earn','Paid each time it is used'],['/workers','Workers','Whole jobs, paid on a pass'],['/tested','Tested','Every AI, before it is listed'],['/build','Build','API, SDK, MCP, chat box'],['/token','$FERUS','What the token does'],['/store','Store','Every AI that is listed'],['/docs','Documentation','Every call, with samples']];
    var here=location.pathname.replace(/\/$/,'')||'/';
    var btn=document.createElement('button');
    btn.className='ic menu-btn'; btn.id='menu-btn'; btn.type='button';
    btn.setAttribute('aria-label','Menu'); btn.setAttribute('aria-expanded','false'); btn.setAttribute('aria-controls','menu');
    btn.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8.5h16"/><path d="M4 15.5h16"/></svg>';
    tools.appendChild(btn);
    var panel=document.createElement('div');
    panel.className='menu'; panel.id='menu'; panel.setAttribute('inert','');
    var more=$$('a.ic',tools).map(function(a){return '<a href="'+a.getAttribute('href')+'">'+(a.getAttribute('aria-label')||'')+'</a>'}).join('');
    panel.innerHTML='<nav class="menu-list" aria-label="All pages">'+pages.map(function(p,i){return '<a href="'+p[0]+'" style="--i:'+i+'"'+(p[0]===here?' aria-current="page"':'')+'><b>'+p[1]+'</b><span>'+p[2]+'</span></a>'}).join('')+'</nav>'+(more?'<div class="menu-more">'+more+'</div>':'');
    var shade=document.createElement('div'); shade.className='menu-shade';
    head.parentNode.insertBefore(panel,head.nextSibling); head.parentNode.insertBefore(shade,panel.nextSibling);
    doc.classList.add('has-menu');
    var setMenu=function(open){
      doc.classList.toggle('menu-open',open); btn.setAttribute('aria-expanded',open?'true':'false');
      if(open)panel.removeAttribute('inert'); else panel.setAttribute('inert','');
    };
    btn.addEventListener('click',function(){setMenu(!doc.classList.contains('menu-open'))});
    shade.addEventListener('click',function(){setMenu(false)});
    panel.addEventListener('click',function(e){if(e.target.closest&&e.target.closest('a'))setMenu(false)});
    document.addEventListener('keydown',function(e){if(e.key==='Escape'&&doc.classList.contains('menu-open')){setMenu(false);btn.focus()}});
    var wide=window.matchMedia('(min-width:1101px)'), shut=function(){if(wide.matches)setMenu(false)};
    if(wide.addEventListener)wide.addEventListener('change',shut); else if(wide.addListener)wide.addListener(shut);
  }

  /* the few outside addresses come from the settings, not from the page */
  var L=window.FERUS_LINKS;
  if(L){
    $$('a[href="https://github.com/"]').forEach(function(a){a.href=L.github});
    $$('a[href="https://x.com/"]').forEach(function(a){a.href=L.x});
    $$('a.buy').forEach(function(a){if(L.buy&&L.buy!=='/token'){a.href=L.buy;a.target='_blank';a.rel='noopener'}});
  }

  /* reveal */
  var io=new IntersectionObserver(function(es){es.forEach(function(e){if(e.isIntersecting){e.target.classList.add('in');io.unobserve(e.target)}})},{rootMargin:'0px 0px -12% 0px',threshold:.12});
  $$('[data-r]').forEach(function(el){io.observe(el)});
})();
