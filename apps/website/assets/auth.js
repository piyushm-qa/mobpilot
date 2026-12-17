// MobPilot account pages. Talks to the MobPilot API (supabase/functions/api, at /api).
// Security notes:
// - The access token lives only in memory. The refresh token is an httpOnly cookie the script cannot read.
// - The API accepts the refresh cookie only from an allowed Origin, which browsers always send on POST.
// - Email links carry their token in the URL fragment (#token=...), which is removed from the address bar at once.
// Every API response is { meta: { message, success, status, code }, data }.
(function () {
  'use strict';

  // The page's <meta name="mobpilot-api">: empty means this site, whose /api is the MobPilot API.
  var API = ((document.querySelector('meta[name="mobpilot-api"]') || {}).content || '').trim().replace(/\/+$/, '');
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
        .then(function () { return authed('/api/user/self'); })
        .then(renderAccount)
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
    },
  };

  /**
   * Whether this person may use the MobPilot app. People who sign up here wait until an admin
   * approves them; the admin panel's approval also sends them an email.
   */
  var ACCESS = {
    approved: { label: 'Approved', tone: 'active', text: 'Sign in to the MobPilot app with this email and your password.' },
    waiting: { label: 'Waiting for approval', tone: 'provisioning', text: "Your admin approves new accounts. We'll email you when you can sign in to the MobPilot app." },
    off: { label: 'Access off', tone: 'setup_failed', text: 'Your access to the MobPilot app is off. Ask your admin to turn it on again.' },
  };

  function renderAccount(me) {
    $('#loading').hidden = true;
    $('#content').hidden = false;
    $('#hello').textContent = 'Hi ' + me.first_name;
    $('#me-name').textContent = me.name;
    $('#me-email').textContent = me.email;
    $('#me-since').textContent = new Date(me.created_at).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
    var access = ACCESS[me.desktop_access] || ACCESS.waiting;
    var status = $('#access-status');
    status.className = 'status ' + access.tone;
    status.textContent = access.label;
    $('#access-meta').textContent = 'Windows and Ubuntu';
    $('#access-text').textContent = !me.email_verified && me.desktop_access !== 'approved'
      ? 'Confirm your email first. Your admin can approve your account once it is confirmed.'
      : access.text;
    $('#access-download').hidden = me.desktop_access !== 'approved';
    var banner = $('#verify-banner');
    if (!me.email_verified) {
      banner.hidden = false;
      $('#banner-resend').addEventListener('click', function () {
        api('/api/auth/resend-verification', { method: 'POST', body: { email: me.email } })
          .then(function () { show($('#banner-alert'), 'A new link is on its way to ' + me.email + '.', 'info'); })
          .catch(function (err) { show($('#banner-alert'), err.message, 'error'); });
      });
    }
  }

  document.addEventListener('DOMContentLoaded', function () {
    wirePasswordToggles();
    var page = document.body.dataset.page;
    if (pages[page]) pages[page]();
  });
})();
