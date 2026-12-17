/* Download page (download.html).
 *
 * Works out which computer opened the page (the same rules as the office server's download page,
 * apps/admin/src/public/detect.ts) and lists the published installers: from GET /api/app/downloads when
 * the MobPilot API can be reached, otherwise from the site's own list (<meta name="mobpilot-downloads">,
 * assets/downloads.json), whose files are in MobPilot's Vercel Blob store. Without either the page still
 * gives every install step and points to the download link in the invite email.
 *
 * The API address is the page's <meta name="mobpilot-api">, like the sign-in pages; empty means this site,
 * which is how the cloud server serves it (docs/CLOUD_SERVER.md). Another origin is only asked over https: asking a plain-http or local address (such as http://localhost:8787) from the
 * public site would fail, and browsers would first ask each visitor for access to their local network.
 * Text from either list is only ever set with textContent. Download links must point at files under
 * /downloads/ in a Vercel Blob store, or, from the API only, at the API's own release files.
 */
(function () {
  'use strict';

  var API = ((document.querySelector('meta[name="mobpilot-api"]') || {}).content || '').trim().replace(/\/+$/, '');
  var apiBase = function () { return API || location.origin; };
  var LIST = ((document.querySelector('meta[name="mobpilot-downloads"]') || {}).content || '').trim();
  var source = 'api'; // where the shown list came from: 'api' or 'list'
  var $ = function (id) { return document.getElementById(id); };

  var PLATFORMS = {
    windows: { platform: 'win32', name: 'Windows', needs: 'Windows 10 or 11', kind: 'Installer (.exe)', icon: '#i-windows' },
    linux: { platform: 'linux', name: 'Linux', needs: 'Ubuntu, Debian and other systems that install .deb packages', kind: 'Package (.deb)', icon: '#i-linux' },
  };
  var OS_OF_PLATFORM = { win32: 'windows', linux: 'linux' };
  var OS_NAME = { windows: 'Windows', linux: 'Linux', mac: 'macOS', android: 'Android', ios: 'iPhone or iPad', chromeos: 'ChromeOS', unknown: 'this computer' };
  var INVITE_NOTE = "Use the download link in your MobPilot invite email. Can't find it? Ask your MobPilot admin.";

  // ─── Which computer is this ───────────────────────────────────────────────
  function detect() {
    var ua = (navigator.userAgent || '') + ' ' + (navigator.platform || '');
    // Android and ChromeOS also say "Linux", so they are checked first.
    if (/android/i.test(ua)) return { os: 'android', arch: null };
    if (/iphone|ipad|ipod/i.test(ua)) return { os: 'ios', arch: null };
    if (/\bCrOS\b/.test(ua)) return { os: 'chromeos', arch: null };
    if (/windows|win32|win64/i.test(ua)) return { os: 'windows', arch: /\b(arm64|aarch64)\b/i.test(ua) ? 'arm64' : 'x64' };
    // iPads ask for the desktop site and then look like a Mac, except for their touch screen.
    if (/macintosh|mac os|macintel|macppc/i.test(ua)) return { os: (navigator.maxTouchPoints || 0) > 1 ? 'ios' : 'mac', arch: null };
    if (/linux|x11/i.test(ua)) {
      if (/\b(aarch64|arm64|armv8)/i.test(ua)) return { os: 'linux', arch: 'arm64' };
      if (/\barm/i.test(ua)) return { os: 'linux', arch: 'other' };
      if (/x86_64|amd64|\bx64\b/i.test(ua)) return { os: 'linux', arch: 'x64' };
      if (/\b(i[3-6]86|x86)\b/i.test(ua)) return { os: 'linux', arch: 'other' };
      return { os: 'linux', arch: null };
    }
    return { os: 'unknown', arch: null };
  }

  /** The installer for this computer, or null when none of the published ones runs on it. */
  function pick(items, system) {
    var p = PLATFORMS[system.os];
    if (!p) return null;
    var mine = items.filter(function (i) { return i.platform === p.platform; });
    // A browser that does not name the processor is almost always on a 64-bit Intel or AMD PC.
    var want = system.arch || 'x64';
    var exact = mine.filter(function (i) { return i.arch === want; })[0];
    if (exact) return exact;
    // Windows on ARM runs the x64 installer too.
    if (system.os === 'windows') return mine.filter(function (i) { return i.arch === 'x64'; })[0] || null;
    return null;
  }

  // ─── Small helpers ────────────────────────────────────────────────────────
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function icon(id, cls) {
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('aria-hidden', 'true');
    if (cls) svg.setAttribute('class', cls);
    var use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', id);
    svg.appendChild(use);
    return svg;
  }
  /** "Installer (.exe) · 64-bit · 91.2 MB": wraps between the parts, never inside one. */
  function facts(node, parts) {
    node.textContent = '';
    parts = parts.filter(Boolean);
    parts.forEach(function (p, n) {
      if (n > 0) node.appendChild(document.createTextNode(' '));
      node.appendChild(el('span', null, p + (n < parts.length - 1 ? ' ·' : '')));
    });
  }
  function archName(a) { return a === 'arm64' ? 'ARM 64-bit' : a === 'x64' ? '64-bit' : a; }
  function buttonName(i) {
    var p = PLATFORMS[OS_OF_PLATFORM[i.platform]];
    return (p ? p.name : i.platform) + (i.arch === 'arm64' ? ' (ARM)' : '');
  }
  function bytes(n) {
    if (!(n > 0)) return null;
    if (n < 1024 * 1024) return Math.max(1, Math.round(n / 1024)) + ' KB';
    if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB';
    return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB';
  }
  function date(s) {
    var d = s ? new Date(s) : null;
    return d && !isNaN(d) ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : null;
  }

  /** Whether this page may ask the API (see the note at the top). */
  function apiUsable() {
    var u;
    try { u = new URL(apiBase()); } catch (_) { return false; }
    if (u.origin === location.origin || u.protocol === 'https:') return true;
    var here = location.hostname;
    return u.protocol === 'http:' && (here === u.hostname || here === 'localhost' || here === '127.0.0.1');
  }

  /** Installers kept in MobPilot's Vercel Blob store, under /downloads/. */
  var BLOB_FILE = /^https:\/\/[a-z0-9]+\.public\.blob\.vercel-storage\.com\/downloads\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+(\?download=1)?$/;

  /** The full address of a release file, or null when the path is not one we trust for the list shown. */
  function fileUrl(path) {
    if (typeof path !== 'string') return null;
    // Blob files come from the site's list, or from the API, which passes that same list on.
    if (BLOB_FILE.test(path)) return path;
    if (source === 'list') return null;
    if (!/^\/api\/app\/releases\/[A-Za-z0-9-]+\/file$/.test(path)) return null;
    try {
      var u = new URL(path, apiBase() + '/');
      return u.origin === new URL(apiBase()).origin ? u.href : null;
    } catch (_) { return null; }
  }

  // ─── The card at the top ──────────────────────────────────────────────────
  var card = $('offer');
  var get = $('offer-get');

  function offer(title, iconId, factParts, note, opts) {
    opts = opts || {};
    $('offer-title').textContent = title;
    $('offer-icon').setAttribute('href', iconId);
    facts($('offer-facts'), factParts);
    $('offer-note').textContent = note;
    card.classList.toggle('ready', !!opts.href);
    get.hidden = !opts.href;
    if (opts.href) {
      get.href = opts.href;
      $('offer-get-label').textContent = opts.label;
    } else {
      get.removeAttribute('href');
    }
    $('offer-retry').hidden = !opts.retry;
    $('offer-more').textContent = opts.more || 'See how to install';
    $('waitlist').hidden = !opts.waitlist || !!joined;
    $('waitlist-done').hidden = !opts.waitlist || !joined;
  }

  /** What the card says before (or without) the list of installers. */
  function offerWithoutList(system) {
    var p = PLATFORMS[system.os];
    if (p) {
      if (system.arch === 'other') {
        offer('No download for this computer', '#i-monitor', [p.name],
          'MobPilot for ' + p.name + " needs a 64-bit processor. This computer's processor isn't supported.");
      } else {
        offer('MobPilot for ' + p.name, p.icon, [p.needs], INVITE_NOTE);
      }
      return;
    }
    if (system.os === 'mac') {
      offer('MobPilot for macOS is coming soon', '#i-monitor', [],
        "Leave your email and we'll let you know when it's ready. Until then, MobPilot runs on Windows and Linux.",
        { more: 'See the other platforms', waitlist: true });
    } else if (system.os === 'android' || system.os === 'ios') {
      offer('Open this page on your computer', '#i-monitor', [],
        'MobPilot is a desktop app. Open this page on your Windows or Linux computer to download it.');
    } else if (system.os === 'chromeos') {
      offer('No download for ChromeOS', '#i-monitor', [], 'MobPilot runs on Windows and Linux. There is no version for ChromeOS.', { more: 'See the other platforms' });
    }
    // Unknown: the page's own "Windows and Linux" text stays.
  }

  // ─── The platform cards ───────────────────────────────────────────────────
  function markThisComputer(system) {
    Object.keys(PLATFORMS).forEach(function (os) {
      var on = os === system.os && system.arch !== 'other';
      $('p-' + os).classList.toggle('mine', on);
      $('p-' + os).querySelector('.dl-this').hidden = !on;
    });
  }

  function fillPlatform(os, files, mine) {
    var p = PLATFORMS[os];
    var box = $('p-' + os);
    var list = box.querySelector('.dl-files');
    list.textContent = '';
    if (files.length === 0) {
      list.appendChild(el('li', null, 'Not published yet. Ask your MobPilot admin.'));
    }
    files.forEach(function (f) {
      var href = fileUrl(f.download_path);
      var row = el('li');
      var text = el('div');
      text.appendChild(el('p', 'dl-file-name', p.kind + ' · ' + archName(f.arch)));
      var meta = el('p', 'dl-file-facts');
      facts(meta, ['Version ' + f.version, bytes(f.size_bytes), date(f.published_at)]);
      text.appendChild(meta);
      row.appendChild(text);
      if (href) {
        var a = el('a', 'btn ' + (f === mine ? 'btn-accent' : 'btn-quiet'));
        a.href = href;
        a.setAttribute('download', f.file_name || '');
        a.setAttribute('aria-label', 'Download ' + (f.file_name || p.kind));
        a.appendChild(icon('#i-download'));
        a.appendChild(document.createTextNode('Download'));
        row.appendChild(a);
      }
      list.appendChild(row);
    });
    list.hidden = false;

    // Checksums, so people can check what they downloaded.
    var sums = box.querySelector('.dl-sums');
    var dl = sums.querySelector('dl');
    dl.textContent = '';
    files.forEach(function (f) {
      if (!f.sha512) return;
      var wrap = el('div');
      wrap.appendChild(el('dt', null, f.file_name));
      wrap.appendChild(el('dd', null, f.sha512));
      dl.appendChild(wrap);
    });
    sums.querySelector('summary').textContent = 'Check the ' + (files.length === 1 ? 'file' : 'files') + ' (SHA-512)';
    sums.hidden = dl.children.length === 0;

    if (os === 'linux') {
      var deb = (mine && mine.platform === 'linux' ? mine : files[0]);
      if (deb && /^[\w.+-]+\.deb$/.test(deb.file_name || '')) {
        $('deb-command').textContent = 'sudo apt install ./' + deb.file_name;
        $('deb-hint').hidden = true;
      }
    }
  }

  // ─── The list from the API ────────────────────────────────────────────────
  function load(system) {
    source = apiUsable() ? 'api' : 'list';
    var url = source === 'api' ? apiBase() + '/api/app/downloads' : LIST;
    $('offer-note').textContent = 'Loading the downloads…';
    $('offer-retry').hidden = true;
    var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 10000) : null;
    (url ? fetch(url, { headers: { Accept: 'application/json' }, cache: 'no-cache', signal: ctrl ? ctrl.signal : undefined }) : Promise.reject(new Error('no list')))
      .then(function (res) {
        if (!res.ok) throw new Error('status ' + res.status);
        return res.json();
      })
      .then(function (body) {
        var items = source === 'api'
          ? (body && body.data && Array.isArray(body.data.downloads) ? body.data.downloads : null)
          : (body && Array.isArray(body.downloads) ? body.downloads : null);
        if (!items) throw new Error('bad answer');
        // Sign-in and in-app updates came together (MobPilot 4.1). Installers older than that have neither,
        // so the site's list says "sign_in": false and the page leaves those steps out.
        if (source === 'list') signInSteps(body.sign_in !== false);
        show(items.filter(function (i) { return i && OS_OF_PLATFORM[i.platform]; }), system);
      })
      .catch(function () {
        offerWithoutList(system);
        $('offer-note').textContent = "Couldn't load the downloads. Try again, or use the download link in your MobPilot invite email.";
        $('offer-retry').hidden = false;
      })
      .then(function () { if (timer) clearTimeout(timer); });
  }

  function signInSteps(on) {
    Array.prototype.forEach.call(document.querySelectorAll('[data-sign-in]'), function (n) { n.hidden = !on; });
    Array.prototype.forEach.call(document.querySelectorAll('[data-no-sign-in]'), function (n) { n.hidden = on; });
  }

  function show(items, system) {
    var mine = pick(items, system);
    Object.keys(PLATFORMS).forEach(function (os) {
      fillPlatform(os, items.filter(function (i) { return i.platform === PLATFORMS[os].platform; }), mine);
    });

    if (items.length === 0) {
      offer('No version is ready yet', '#i-monitor', [], 'Ask your MobPilot admin when the first version will be published.');
      return;
    }
    if (mine) {
      var p = PLATFORMS[OS_OF_PLATFORM[mine.platform]];
      var href = fileUrl(mine.download_path);
      offer('MobPilot ' + mine.version + ' for ' + buttonName(mine), p.icon,
        [p.kind, archName(mine.arch), bytes(mine.size_bytes), date(mine.published_at)],
        href ? 'For ' + p.needs + '.' : INVITE_NOTE,
        href ? { href: href, label: 'Download for ' + buttonName(mine), more: 'Other platforms' } : null);
      return;
    }
    var known = PLATFORMS[system.os];
    if (known && system.arch !== 'other') {
      var published = items.some(function (i) { return i.platform === known.platform; });
      offer('No download for this computer', '#i-monitor', [], published
        ? 'MobPilot for ' + known.name + " isn't published for this computer's processor yet. Ask your MobPilot admin."
        : 'MobPilot for ' + known.name + " isn't published yet. Ask your MobPilot admin when it will be.",
        { more: 'See all downloads' });
      return;
    }
    if (system.os === 'unknown') {
      offer('Choose your download', '#i-monitor', [], 'Choose the version for your computer below.', { more: 'See all downloads' });
      return;
    }
    offerWithoutList(system);
  }

  // ─── The macOS waitlist (api/waitlist.js) ─────────────────────────────────
  var joined = null; // the address once it is on the list
  var EMAIL = /^[^\s@<>()[\]\\,;:"]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

  function waitlistError(text) {
    $('waitlist-err').textContent = text;
    if (text) $('waitlist-email').setAttribute('aria-invalid', 'true');
    else $('waitlist-email').removeAttribute('aria-invalid');
  }

  $('waitlist').addEventListener('submit', function (e) {
    e.preventDefault();
    var input = $('waitlist-email');
    var send = $('waitlist-send');
    var email = input.value.trim();
    if (!EMAIL.test(email) || email.length > 254) {
      waitlistError('Enter an email address like name@company.com.');
      input.focus();
      return;
    }
    waitlistError('');
    send.disabled = true;
    send.textContent = 'Adding you…';
    fetch('/api/waitlist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ email: email, platform: 'macos', website: $('waitlist-website').value }),
    })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (body) { return { ok: res.ok, body: body }; });
      })
      .then(function (r) {
        if (r.ok) {
          joined = email;
          $('waitlist-done-text').textContent = "You're on the list. We'll email " + email + ' when MobPilot for macOS is ready.';
          $('waitlist').hidden = true;
          $('waitlist-done').hidden = false;
          return;
        }
        waitlistError(r.body && r.body.error === 'email'
          ? 'Enter an email address like name@company.com.'
          : "Couldn't add you just now. Try again in a minute.");
      })
      .catch(function () { waitlistError("Couldn't add you just now. Check your connection and try again."); })
      .then(function () {
        send.disabled = false;
        send.textContent = 'Join the waitlist';
      });
  });
  $('waitlist-email').addEventListener('input', function () { if ($('waitlist-err').textContent) waitlistError(''); });

  // ─── Copy buttons ─────────────────────────────────────────────────────────
  function copyText(text, button) {
    var done = function () {
      button.classList.add('done');
      button.querySelector('.label').textContent = 'Copied';
      setTimeout(function () {
        button.classList.remove('done');
        button.querySelector('.label').textContent = 'Copy';
      }, 2000);
    };
    var old = function () {
      var box = document.createElement('textarea');
      box.value = text;
      box.setAttribute('readonly', '');
      box.className = 'sr';
      document.body.appendChild(box);
      box.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
      box.remove();
      if (ok) done();
    };
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(done, old);
    else old();
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('button[data-copy]');
    if (!b) return;
    var source = $(b.getAttribute('data-copy'));
    if (source) copyText(source.textContent, b);
  });

  // ─── Start ────────────────────────────────────────────────────────────────
  var system = detect();
  markThisComputer(system);
  offerWithoutList(system);
  $('offer-retry').addEventListener('click', function () { load(system); });

  if (apiUsable()) {
    // MobPilot asks for the server address only when its installer came from somewhere else.
    if (/^https:/.test(API)) {
      $('server-address').textContent = API;
      $('server').hidden = false;
    }
    load(system);
  } else if (LIST) {
    load(system);
  }
})();
