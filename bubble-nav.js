/* WCM : bulle qui glisse d'un élément à l'autre (onglets, navigation, filtres, bascules).
   Aucune dépendance. Script classique : fonctionne aussi en ouvrant le fichier directement.

   La bulle est un seul élément. Ses deux bords sont deux ressorts indépendants :
   le bord avant part vite, le bord arrière suit avec du retard. La bulle s'étire
   dans le sens du déplacement puis reprend sa forme. Un clic pendant le
   mouvement change la cible sans casser la vitesse en cours. */
(function (root) {
  'use strict';

  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)');

  // Ressort amorti : response = secondes pour approcher la cible, damping 1 = sans rebond
  function makeSpring(response, damping) {
    var w = (2 * Math.PI) / response;
    return { k: w * w, c: 2 * damping * w, x: 0, v: 0, t: 0 };
  }
  function step(s, dt) {
    var a = -s.k * (s.x - s.t) - s.c * s.v;
    s.v += a * dt;
    s.x += s.v * dt;
  }
  function atRest(s) {
    return Math.abs(s.x - s.t) < 0.05 && Math.abs(s.v) < 0.5;
  }

  function bubbleNav(group, opts) {
    opts = opts || {};
    var itemSel = opts.items || '[role="tab"], a, button';
    var items = Array.prototype.slice.call(group.querySelectorAll(itemSel));
    if (!items.length) return null;

    var isTabs = group.getAttribute('role') === 'tablist';
    var panels = opts.panels !== false && isTabs ? items.map(function (el) {
      var id = el.getAttribute('aria-controls');
      return id ? document.getElementById(id) : null;
    }) : [];

    var bubble = document.createElement('span');
    bubble.className = 'wcm-bubble';
    bubble.setAttribute('aria-hidden', 'true');
    group.insertBefore(bubble, group.firstChild);

    var left = makeSpring(0.42, 1);     // bord gauche
    var right = makeSpring(0.42, 1);    // bord droit
    var active = Math.max(0, items.findIndex(function (el) {
      return el.getAttribute('aria-selected') === 'true' || el.getAttribute('aria-current');
    }));
    var raf = 0, last = 0, placed = false, box = { top: 0, height: 0 };

    function rect(i) {
      var el = items[i], g = group.getBoundingClientRect(), r = el.getBoundingClientRect();
      return { l: r.left - g.left, r: r.right - g.left, t: r.top - g.top, h: r.height, gw: g.width, gh: g.height };
    }

    function paint() {
      var gw = group.clientWidth, gh = group.clientHeight;
      var top = box.top, bottom = gh - box.top - box.height;
      var radius = box.height / 2;
      bubble.style.clipPath = 'inset(' + top.toFixed(1) + 'px ' + Math.max(0, gw - right.x).toFixed(1) +
        'px ' + Math.max(0, bottom).toFixed(1) + 'px ' + Math.max(0, left.x).toFixed(1) + 'px round ' + radius + 'px)';
    }

    function frame(now) {
      var dt = Math.max(0, Math.min((now - last) / 1000, 1 / 20));
      last = now;
      var n = 4;                       // sous-pas pour rester stable
      for (var i = 0; i < n; i++) { step(left, dt / n); step(right, dt / n); }
      paint();
      raf = (atRest(left) && atRest(right)) ? 0 : requestAnimationFrame(frame);
      if (!raf) { left.x = left.t; right.x = right.t; left.v = right.v = 0; paint(); }
    }

    function moveTo(i, instant) {
      var r = rect(i);
      box.top = r.t; box.height = r.h;
      var forward = r.l >= left.t;
      // bord avant rapide, bord arrière lent : la bulle s'étire dans le sens du mouvement
      var fast = makeSpring(0.26, 0.9), slow = makeSpring(0.42, 1);
      var front = forward ? right : left, back = forward ? left : right;
      front.k = fast.k; front.c = fast.c; back.k = slow.k; back.c = slow.c;
      left.t = r.l; right.t = r.r;
      if (instant || reduce.matches || !placed) {
        left.x = left.t; right.x = right.t; left.v = right.v = 0; placed = true;
        paint();
        return;
      }
      if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); }
    }

    function showPanel(i, dir) {
      if (!panels.length) return;
      panels.forEach(function (p, j) {
        if (!p) return;
        p.getAnimations().forEach(function (a) { a.cancel(); });
        p.hidden = j !== i;
      });
      var p = panels[i];
      if (p && !reduce.matches && dir && p.animate) {
        p.animate(
          [{ opacity: 0, transform: 'translateX(' + (dir * 14) + 'px)' }, { opacity: 1, transform: 'none' }],
          { duration: 240, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' }
        );
      }
    }

    function select(i, fromUser) {
      if (i === active && placed) return;
      var dir = i > active ? 1 : -1;
      items.forEach(function (el, j) {
        var on = j === i;
        if (isTabs) { el.setAttribute('aria-selected', on ? 'true' : 'false'); el.tabIndex = on ? 0 : -1; }
        else if (on) el.setAttribute('aria-current', 'true'); else el.removeAttribute('aria-current');
        el.classList.toggle('is-active', on);
      });
      active = i;
      moveTo(i, false);
      showPanel(i, dir);
      if (opts.onChange) opts.onChange(items[i], i, dir);
      if (fromUser && isTabs) items[i].focus();
    }

    items.forEach(function (el, i) {
      el.addEventListener('click', function (e) {
        if (el.tagName === 'A' && opts.preventLinks) e.preventDefault();
        select(i, false);
      });
      if (opts.hover) {
        el.addEventListener('pointerenter', function (e) { if (e.pointerType === 'mouse') moveTo(i, false); });
      }
    });
    if (opts.hover) group.addEventListener('pointerleave', function () { moveTo(active, false); });

    if (isTabs) {
      group.addEventListener('keydown', function (e) {
        var k = e.key, n = items.length, i = active;
        if (k === 'ArrowRight') i = (active + 1) % n;
        else if (k === 'ArrowLeft') i = (active - 1 + n) % n;
        else if (k === 'Home') i = 0;
        else if (k === 'End') i = n - 1;
        else return;
        e.preventDefault();
        select(i, true);
      });
    }

    // Initialisation : état courant sans animation
    items.forEach(function (el, j) {
      el.classList.toggle('is-active', j === active);
      if (isTabs) { el.setAttribute('aria-selected', j === active ? 'true' : 'false'); el.tabIndex = j === active ? 0 : -1; }
    });
    if (panels.length) panels.forEach(function (p, j) { if (p) p.hidden = j !== active; });
    moveTo(active, true);

    // Remesure quand la taille ou la police change
    var ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(function () { moveTo(active, true); }) : null;
    if (ro) ro.observe(group);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { moveTo(active, true); });

    return {
      select: function (i) { select(i, false); },
      destroy: function () { cancelAnimationFrame(raf); if (ro) ro.disconnect(); bubble.remove(); }
    };
  }

  root.WCM = root.WCM || {};
  root.WCM.bubbleNav = bubbleNav;
})(window);
