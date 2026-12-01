// MobPilot account pages. Talks to the MobPilot API (apps/new_api).
// Security notes:
// - The access token lives only in memory. The refresh token is an httpOnly cookie the script cannot read.
// - The API accepts the refresh cookie only from an allowed Origin, which browsers always send on POST.
// - Email links carry their token in the URL fragment (#token=...), which is removed from the address bar at once.
// Every API response is { meta: { message, success, status, code }, data }.
(function () {
  'use strict';

  var API = (document.querySelector('meta[name="mobpilot-api"]') || {}).content || 'http://localhost:8787';
  var accessToken = null;
  var refreshing = null;

  function ApiError(status, body) {
    var meta = (body && body.meta) || {};
    var data = (body && body.data) || {};
    this.status = status;
    this.code = meta.code || 'NETWORK_ERROR';
    this.message = meta.message || 'Something went wrong. Check your connection and try again.';
    this.issues = (data.errors || []).map(function (e) { return { path: e.field, message: e.message }; });
  }

  function api(path, opts) {
    opts = opts || {};
    var headers = Object.assign({}, opts.headers);
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    if (opts.auth && accessToken) headers.Authorization = 'Bearer ' + accessToken;
    return fetch(API + path, {
      method: opts.method || 'GET',
      headers: headers,
      credentials: 'include',
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    }).then(function (res) {
      return res.text().then(function (text) {
        var body = null;
        try { body = text ? JSON.parse(text) : null; } catch (_) { body = null; }
        if (!res.ok) throw new ApiError(res.status, body);
        return body ? body.data : null;
      });
    }, function () {
      throw new ApiError(0, null);
    });
  }

  // One refresh at a time, so two calls never race and trip the reuse detection.
  function refresh() {
    if (!refreshing) {
      refreshing = api('/api/auth/refresh-token', { method: 'POST' })
        .then(function (r) { accessToken = r.access_token; return r; })
        .finally(function () { refreshing = null; });
    }
    return refreshing;
  }

  function authed(path, opts) {
    opts = Object.assign({}, opts, { auth: true });
    return api(path, opts).catch(function (err) {
      if (err.status !== 401) throw err;
      return refresh().then(function () { return api(path, opts); });
    });
  }

  // ---------------- small UI helpers ----------------

  function $(sel, root) { return (root || document).querySelector(sel); }

  function show(el, text, kind) {
    if (!el) return;
    el.className = 'alert ' + (kind || 'error');
    el.textContent = text || '';
  }

  function clearFieldErrors(form) {
    form.querySelectorAll('.err').forEach(function (e) { e.textContent = ''; });
    form.querySelectorAll('[aria-invalid]').forEach(function (i) { i.removeAttribute('aria-invalid'); });
  }

  function showFieldErrors(form, issues) {
    var shown = false;
    issues.forEach(function (issue) {
      var input = form.querySelector('[name="' + issue.path + '"]');
      var slot = form.querySelector('[data-err-for="' + issue.path + '"]');
      if (input) input.setAttribute('aria-invalid', 'true');
      if (slot && !slot.textContent) { slot.textContent = issue.message; shown = true; }
    });
    return shown;
  }

  function busy(btn, on, label) {
    if (!btn) return;
    if (on) { btn.dataset.label = btn.textContent; btn.textContent = label || 'Please wait…'; btn.disabled = true; }
    else { btn.textContent = btn.dataset.label || btn.textContent; btn.disabled = false; }
  }

  function handleError(form, alertEl, err) {
    var fieldCodes = err.code === 'VALIDATION_FAILED' || err.code === 'UNEXPECTED_FIELDS';
    if (fieldCodes && showFieldErrors(form, err.issues)) {
      show(alertEl, '');
      var first = form.querySelector('[aria-invalid="true"]');
      if (first) first.focus();
      return;
    }
    show(alertEl, err.message, 'error');
  }

  function formData(form) {
    var data = {};
    new FormData(form).forEach(function (v, k) { data[k] = typeof v === 'string' ? v : ''; });
    return data;
  }

  /** Reads #token=... and removes it from the address bar and history straight away. */
  function takeFragmentToken() {
    var m = /(?:^|[#&])token=([A-Za-z0-9_-]+)/.exec(location.hash);
    if (location.hash) history.replaceState(null, '', location.pathname + location.search);
    return m ? m[1] : null;
  }

  function newIdempotencyKey() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2);
  }

  function wirePasswordToggles() {
    document.querySelectorAll('.pw-toggle').forEach(function (b) {
      b.addEventListener('click', function () {
        var input = b.parentElement.querySelector('input');
        var reveal = input.type === 'password';
        input.type = reveal ? 'text' : 'password';
        b.setAttribute('aria-pressed', String(reveal));
        b.setAttribute('aria-label', reveal ? 'Hide password' : 'Show password');
      });
    });
  }

  /** Live feedback: the 8-character rule turns green when met, and "Passwords match" appears. */
  function wirePasswordRules(form) {
    var pw = form.querySelector('[name="password"]');
    var cf = form.querySelector('[name="confirm"]');
    var rule = document.getElementById('password-hint');
    var match = document.getElementById('confirm-match');
    if (!pw) return;
    function update() {
      if (rule && rule.classList.contains('rule')) rule.classList.toggle('met', Array.from(pw.value).length >= 8);
      if (match && cf) match.hidden = !(cf.value && cf.value === pw.value);
    }
    pw.addEventListener('input', update);
    if (cf) cf.addEventListener('input', update);
    form.addEventListener('reset', function () { setTimeout(update, 0); });
  }

  /** Moves the sign-up progress indicator to step n (1 to 3). */
  function setStep(n) {
    var list = document.querySelector('.progress-steps');
    if (!list) return;
    list.querySelectorAll('li').forEach(function (li, i) {
      var step = i + 1;
      li.classList.toggle('done', step < n);
      if (step === n) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
      var sr = li.querySelector('.sr');
      if (sr) sr.textContent = step < n ? ' (done)' : '';
    });
  }

  /**
   * After a successful sign-up: close the form, show what to do next, then move to the sign-in page.
   * The move waits 10 seconds and can be cancelled (WCAG 2.2.1, timing adjustable).
   * The sign-up response is the same for new and existing emails, so the wording stays neutral.
   */
  function showSignupSuccess(form, email) {
    form.hidden = true;
    form.reset();
    setStep(2);
    $('#signup-intro').hidden = true;
    $('#signin-hint').hidden = true;
    $('#sent-email').textContent = email;
    var target = 'signin.html?registered=1&email=' + encodeURIComponent(email);
    $('#go-signin').setAttribute('href', target);
    $('#sent-state').hidden = false;
    $('#sent-state h1').focus();
    window.scrollTo(0, 0);

    var left = 10;
    var secondsEl = $('#redirect-seconds');
    var note = $('#redirect-note');
    var timer = setInterval(function () {
      left -= 1;
      secondsEl.textContent = String(left);
      if (left <= 0) {
        clearInterval(timer);
        location.assign(target);
      }
    }, 1000);
    $('#stay').addEventListener('click', function () {
      clearInterval(timer);
      note.textContent = 'You can go to the sign-in page whenever you are ready.';
    });
  }

  /**
   * Live run in the side-panel showcase: tests queue, run and resolve one by one; the failure marks the
   * real screenshot, draws the evidence box on the phone and files the bug. Loops while visible, pauses
   * off screen or in a background tab, and never runs for people who prefer reduced motion.
   */
  function liveRun() {
    var showcase = document.querySelector('.showcase');
    if (!showcase || !window.matchMedia || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    var card = showcase.querySelector('.run-card');
    if (!card) return;
    var rows = Array.prototype.slice.call(card.querySelectorAll('.run-rows li'));
    var count = card.querySelector('.run-count');
    var progress = card.querySelector('.run-progress');
    var bug = card.querySelector('.run-bug');
    var mark = showcase.querySelector('.ev-mark');
    var phone = showcase.querySelector('.evidence');
    var ping = showcase.querySelector('.shot-ping');
    var LABEL = { queued: 'Queued', run: 'Running', pass: 'Passed', fail: 'Failed' };
    var timers = [];
    var looping = false;
    var visible = true;

    function later(fn, ms) { timers.push(setTimeout(fn, ms)); }
    function clearTimers() { timers.forEach(clearTimeout); timers = []; }
    function setRow(li, state) {
      li.className = 'is-' + state;
      li.querySelector('.s').textContent = LABEL[state];
    }
    function setDone(n) {
      count.textContent = n + ' of ' + rows.length + ' done';
      progress.setAttribute('data-done', String(n));
    }
    function reset() {
      rows.forEach(function (li) { setRow(li, 'queued'); });
      setDone(0);
      bug.classList.add('is-waiting');
      if (mark) mark.classList.remove('is-found');
      if (ping) ping.classList.remove('is-on');
      if (phone) phone.classList.remove('is-scanning');
    }
    function cycle() {
      clearTimers();
      if (!visible || document.hidden) { looping = false; return; }
      looping = true;
      reset();
      var t = 700;
      rows.forEach(function (li, i) {
        later(function () {
          setRow(li, 'run');
          if (phone) phone.classList.add('is-scanning');
        }, t);
        t += 1150;
        later(function () {
          var result = li.getAttribute('data-result') === 'fail' ? 'fail' : 'pass';
          setRow(li, result);
          li.classList.add('just-done');
          setDone(i + 1);
          if (result === 'fail') {
            if (ping) ping.classList.add('is-on');
            if (mark) mark.classList.add('is-found');
            later(function () { bug.classList.remove('is-waiting'); }, 450);
          }
          if (i === rows.length - 1 && phone) phone.classList.remove('is-scanning');
        }, t);
        t += 280;
      });
      later(cycle, t + 3800);
    }
    function setPaused(paused) {
      showcase.classList.toggle('is-paused', paused);
      if (paused) { clearTimers(); looping = false; }
      else if (!looping) cycle();
    }

    showcase.classList.add('is-live');
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (entries) {
        visible = entries[0].isIntersecting;
        setPaused(!visible || document.hidden);
      }, { threshold: 0.15 }).observe(showcase);
    }
    document.addEventListener('visibilitychange', function () { setPaused(!visible || document.hidden); });
    // Phones hide the showcase (display: none): nothing to animate there.
    if (showcase.offsetParent === null) { setPaused(true); return; }
    cycle();
  }

  // ---------------- pages ----------------

  var pages = {
    signup: function () {
      var form = $('#signup-form');
      wirePasswordRules(form);
      var alertEl = $('#form-alert');
      var params = new URLSearchParams(location.search);
      if (params.get('email')) form.email.value = params.get('email');
      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        clearFieldErrors(form);
        show(alertEl, '');
        var d = formData(form);
        if (d.password !== d.confirm) {
          showFieldErrors(form, [{ path: 'confirm', message: 'Passwords do not match' }]);
          form.confirm.focus();
          return;
        }
        var btn = form.querySelector('button[type="submit"]');
        busy(btn, true, 'Creating your account…');
        var body = { first_name: d.first_name, email: d.email, password: d.password, accept_terms: form.accept_terms.checked };
        if (d.last_name && d.last_name.trim()) body.last_name = d.last_name;
        api('/api/auth/signup', { method: 'POST', body: body })
          .then(function () { showSignupSuccess(form, d.email.trim()); })
          .catch(function (err) { handleError(form, alertEl, err); })
          .finally(function () { busy(btn, false); });
      });
      var resend = $('#resend');
      if (resend) resend.addEventListener('click', function () {
        var info = $('#sent-alert');
        resend.disabled = true;
        // The form is cleared after sign-up, so use the address shown on the success screen.
        api('/api/auth/resend-verification', { method: 'POST', body: { email: $('#sent-email').textContent } })
          .then(function () { show(info, 'If the email is waiting for verification, a new link is on its way. You can ask again after 60 seconds.', 'info'); })
          .catch(function (err) { show(info, err.message, 'error'); })
          .finally(function () { setTimeout(function () { resend.disabled = false; }, 60000); });
      });
    },

    signin: function () {
      var form = $('#signin-form');
      var alertEl = $('#form-alert');
      var params = new URLSearchParams(location.search);
      if (params.get('email')) form.email.value = params.get('email');
      if (params.get('reset') === '1') show(alertEl, 'Your password was changed. Sign in with the new password.', 'success');
      if (params.get('verified') === '1') show(alertEl, 'Email verified. Sign in to continue.', 'success');
      if (params.get('registered') === '1') {
        show(alertEl, 'Registration received. Open the email we sent you and click the link to verify your address, then sign in here.', 'info');
      }
      if (form.email.value) form.password.focus();
      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        clearFieldErrors(form);
        show(alertEl, '');
        var d = formData(form);
        var btn = form.querySelector('button[type="submit"]');
        busy(btn, true, 'Signing in…');
        api('/api/auth/signin', { method: 'POST', body: { email: d.email, password: d.password, client: 'web' } })
          .then(function () { location.assign('account.html'); })
          .catch(function (err) {
            handleError(form, alertEl, err);
            if (err.code === 'INVALID_CREDENTIALS') form.password.select();
          })
          .finally(function () { busy(btn, false); });
      });
    },

    verify: function () {
      var token = takeFragmentToken();
      var ok = $('#verify-ok');
      var bad = $('#verify-bad');
      var waiting = $('#verify-wait');
      if (!token) { waiting.hidden = true; bad.hidden = false; return; }
      api('/api/auth/verify-email', { method: 'POST', body: { token: token } })
        .then(function () { waiting.hidden = true; ok.hidden = false; setStep(3); $('#verify-ok h1').focus(); })
        .catch(function (err) {
          waiting.hidden = true;
          bad.hidden = false;
          if (err.status === 0) $('#verify-bad .lead').textContent = err.message;
        });
      var form = $('#resend-form');
      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var info = $('#resend-alert');
        var btn = form.querySelector('button[type="submit"]');
        busy(btn, true, 'Sending…');
        api('/api/auth/resend-verification', { method: 'POST', body: { email: form.email.value } })
          .then(function () { show(info, 'If that email is waiting for verification, a new link is on its way.', 'info'); })
          .catch(function (err) { handleError(form, info, err); })
          .finally(function () { busy(btn, false); });
      });
    },

    forgot: function () {
      var form = $('#forgot-form');
      var alertEl = $('#form-alert');
      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        clearFieldErrors(form);
        var d = formData(form);
        var btn = form.querySelector('button[type="submit"]');
        busy(btn, true, 'Sending…');
        api('/api/auth/forgot-password', { method: 'POST', body: { email: d.email } })
          .then(function () {
            $('#sent-email').textContent = d.email.trim();
            form.hidden = true;
            $('#forgot-intro').hidden = true;
            $('#sent-state').hidden = false;
          })
          .catch(function (err) { handleError(form, alertEl, err); })
          .finally(function () { busy(btn, false); });
      });
    },

    reset: function () {
      var token = takeFragmentToken();
      var form = $('#reset-form');
      wirePasswordRules(form);
      var alertEl = $('#form-alert');
      if (!token) {
        form.hidden = true;
        show(alertEl, 'This link is missing its code. Request a new reset link.', 'error');
        return;
      }
      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        clearFieldErrors(form);
        show(alertEl, '');
        var d = formData(form);
        if (d.password !== d.confirm) {
          showFieldErrors(form, [{ path: 'confirm', message: 'Passwords do not match' }]);
          return;
        }
        var btn = form.querySelector('button[type="submit"]');
        busy(btn, true, 'Saving…');
        api('/api/auth/reset-password', { method: 'POST', body: { token: token, password: d.password } })
          .then(function () { location.assign('signin.html?reset=1'); })
          .catch(function (err) { handleError(form, alertEl, err); })
          .finally(function () { busy(btn, false); });
      });
    },

    account: function () {
      var alertEl = $('#page-alert');
      refresh()
        .then(function () { return Promise.all([authed('/api/user/self'), authed('/api/organizations/all')]); })
        .then(function (r) {
          renderAccount(r[0], r[1].organizations);
          // Resume the loading state for an organization that is still being set up.
          var pending = r[1].organizations.filter(function (o) { return o.provisioning_status !== 'ready'; })[0];
          if (pending) watchSetup(pending, false);
        })
        .catch(function (err) {
          if (err.status === 401) { location.replace('signin.html'); return; }
          show(alertEl, err.message, 'error');
        });

      $('#logout').addEventListener('click', function () {
        api('/api/auth/logout', { method: 'POST' }).finally(function () { accessToken = null; location.assign('signin.html'); });
      });
      $('#logout-all').addEventListener('click', function () {
        authed('/api/auth/logout-all', { method: 'POST' })
          .finally(function () { accessToken = null; location.assign('signin.html'); });
      });

      var form = $('#org-form');
      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        clearFieldErrors(form);
        show($('#org-alert'), '');
        var d = formData(form);
        var btn = form.querySelector('button[type="submit"]');
        busy(btn, true, 'Creating…');
        var tz = '';
        try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (_) { tz = ''; }
        var body = tz ? { name: d.name, time_zone: tz } : { name: d.name };
        // One key per submit: a double click or a retried request cannot create two organizations.
        authed('/api/organizations/create', { method: 'POST', body: body, headers: { 'Idempotency-Key': newIdempotencyKey() } })
          .then(function (r) {
            form.reset();
            return authed('/api/organizations/all').then(function (list) {
              renderOrgs(list.organizations);
              watchSetup(r.organization, true);
            });
          })
          .catch(function (err) { handleError(form, $('#org-alert'), err); })
          .finally(function () { busy(btn, false); });
      });
    },
  };

  /**
   * Loading state while the organization's own database schema is created in the background.
   * Polls every 1.5 s (every 5 s after two minutes) until the API reports ready or failed.
   */
  var watching = null;
  function watchSetup(org, justCreated) {
    var box = $('#org-setup');
    var text = $('#org-setup-text');
    var spinner = $('#org-setup-spinner');
    var retry = $('#org-retry');
    var started = Date.now();
    if (watching) clearTimeout(watching);

    function setText(message, failed) {
      box.hidden = false;
      box.classList.toggle('failed', !!failed);
      spinner.hidden = !!failed;
      retry.hidden = !failed;
      text.textContent = message;
    }

    function poll() {
      authed('/api/organizations/get/' + encodeURIComponent(org.uuid))
        .then(function (r) {
          var o = r.organization;
          if (o.provisioning_status === 'ready') {
            box.hidden = true;
            watching = null;
            return authed('/api/organizations/all').then(function (list) {
              renderOrgs(list.organizations);
              if (justCreated) {
                show($('#org-alert'), o.status === 'trial'
                  ? o.name + ' is ready. Your 14-day trial has started.'
                  : o.name + ' is ready.', 'success');
              }
            });
          }
          if (o.provisioning_status === 'failed') {
            watching = null;
            setText('Setting up ' + o.name + ' did not finish.', true);
            return null;
          }
          setText('Setting up ' + o.name + '… This usually takes a few seconds.', false);
          watching = setTimeout(poll, Date.now() - started > 120000 ? 5000 : 1500);
          return null;
        })
        .catch(function (err) {
          setText(err.message, true);
          watching = null;
        });
    }

    retry.onclick = function () {
      retry.disabled = true;
      authed('/api/organizations/retry-provisioning/' + encodeURIComponent(org.uuid), { method: 'POST' })
        .then(function () { started = Date.now(); setText('Setting up ' + org.name + ' again…', false); poll(); })
        .catch(function (err) { setText(err.message, true); })
        .finally(function () { retry.disabled = false; });
    };

    setText('Setting up ' + org.name + '… This usually takes a few seconds.', false);
    poll();
  }

  function renderAccount(me, orgs) {
    $('#loading').hidden = true;
    $('#content').hidden = false;
    $('#hello').textContent = 'Hi ' + me.first_name;
    $('#me-name').textContent = me.name;
    $('#me-email').textContent = me.email;
    $('#me-since').textContent = new Date(me.created_at).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
    var banner = $('#verify-banner');
    if (!me.email_verified) {
      banner.hidden = false;
      $('#org-form').hidden = true;
      $('#banner-resend').addEventListener('click', function () {
        api('/api/auth/resend-verification', { method: 'POST', body: { email: me.email } })
          .then(function () { show($('#banner-alert'), 'A new link is on its way to ' + me.email + '.', 'info'); })
          .catch(function (err) { show($('#banner-alert'), err.message, 'error'); });
      });
    }
    renderOrgs(orgs);
  }

  var STATUS_LABEL = { trial: 'Trial', active: 'Active', past_due: 'Payment due', read_only: 'Read-only', suspended: 'Suspended', deleted: 'Deleted' };
  var ROLE_LABEL = { owner: 'Owner', admin: 'Admin', qa_lead: 'QA Lead', qa_tester: 'QA Tester', viewer: 'Viewer' };

  function renderOrgs(orgs) {
    var list = $('#org-list');
    list.textContent = '';
    $('#no-orgs').hidden = orgs.length > 0;
    orgs.forEach(function (o) {
      var li = document.createElement('li');
      var left = document.createElement('div');
      var name = document.createElement('div');
      name.className = 'name';
      name.textContent = o.name;
      var meta = document.createElement('div');
      meta.className = 'meta';
      meta.textContent = ROLE_LABEL[o.role] + ' · ' + o.slug;
      left.append(name, meta);
      var status = document.createElement('span');
      if (o.provisioning_status === 'failed') {
        status.className = 'status setup_failed';
        status.textContent = 'Setup failed';
      } else if (o.provisioning_status !== 'ready') {
        status.className = 'status provisioning';
        status.textContent = 'Setting up…';
      } else {
        status.className = 'status ' + o.status;
        status.textContent = o.status === 'trial' && o.trial_days_left !== null
          ? 'Trial · ' + o.trial_days_left + (o.trial_days_left === 1 ? ' day left' : ' days left')
          : STATUS_LABEL[o.status];
      }
      li.append(left, status);
      list.append(li);
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    wirePasswordToggles();
    liveRun();
    var page = document.body.dataset.page;
    if (pages[page]) pages[page]();
  });
})();
