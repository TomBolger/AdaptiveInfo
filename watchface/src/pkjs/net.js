// XMLHttpRequest only: iOS PebbleKit JS has no fetch(). Timeouts by hand (no xhr.timeout there).

// A dropped connection (no answer at all, not an HTTP error) is tried once more after 1.5 s for
// GETs, and for POSTs that say retry (stateless APIs). The error says how long it took and any
// status the phone saw, which tells a blocked host (fails at once) from a dropped line.
function request(method, url, opts) {
  opts = opts || {};
  var tries = opts.retry != null ? opts.retry : method === 'GET' ? 1 : 0;
  function attempt() {
    return once(method, url, opts).catch(function (e) {
      if (!e.network || tries-- <= 0) throw e;
      return new Promise(function (ok) { setTimeout(ok, 1500); }).then(attempt);
    });
  }
  return attempt();
}

function once(method, url, opts) {
  var t0 = Date.now();
  return new Promise(function (resolve, reject) {
    var xhr = new XMLHttpRequest();
    var done = false;
    var timer = setTimeout(function () {
      if (done) return;
      done = true;
      try { xhr.abort(); } catch (e) {}
      reject(new Error('timeout ' + url.split('?')[0]));
    }, opts.timeoutMs || 20000);
    var got = 0;   // bytes of the answer so far: a drop after some arrived is not the same as none
    xhr.onprogress = function (e) { if (e && e.loaded) got = e.loaded; };
    xhr.open(method, url, true);
    if (opts.binary) xhr.responseType = 'arraybuffer';
    var headers = opts.headers || {};
    Object.keys(headers).forEach(function (k) { xhr.setRequestHeader(k, headers[k]); });
    xhr.onload = function () {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (opts.full) {   // status, text and headers, whatever the status
        resolve({ status: xhr.status, text: xhr.responseText || '', headers: xhr.getAllResponseHeaders() || '' });
        return;
      }
      if (xhr.status < 200 || xhr.status >= 300) {
        var err = new Error('HTTP ' + xhr.status + ' ' + url.split('?')[0]);
        err.status = xhr.status;
        err.body = opts.binary ? "" : xhr.responseText;
        reject(err);
        return;
      }
      if (opts.raw) { resolve(xhr.responseText); return; }
      if (opts.binary) { resolve(new Uint8Array(xhr.response)); return; }
      try { resolve(JSON.parse(xhr.responseText)); } catch (e) { reject(e); }
    };
    xhr.onerror = function () {
      if (done) return;
      done = true;
      clearTimeout(timer);
      var st = 0;
      try { st = xhr.status; } catch (e) {}
      var err = new Error('network error ' + url.split('?')[0] + ' (after ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s' +
                          (st ? ', HTTP ' + st : '') + (got ? ', ' + Math.round(got / 1024) + ' KB in' : ', nothing in') + ')');
      err.network = true;
      if (got) { try { err.partial = xhr.responseText || ''; } catch (e) {} }   // what had arrived (mygemini reads it)
      reject(err);
    };
    xhr.send(opts.body == null ? null : opts.body);
  });
}

function getJson(url, opts) { return request('GET', url, opts); }

function postJson(url, body, opts) {
  opts = opts || {};
  var headers = opts.headers || {};
  headers['Content-Type'] = 'application/json';
  return request('POST', url, { headers: headers, body: JSON.stringify(body), timeoutMs: opts.timeoutMs, retry: opts.retry });
}

function postForm(url, fields, opts) {
  var body = Object.keys(fields).map(function (k) {
    return encodeURIComponent(k) + '=' + encodeURIComponent(fields[k]);
  }).join('&');
  return request('POST', url, {
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body,
    timeoutMs: (opts && opts.timeoutMs) || 25000
  });
}

module.exports = { request: request, getJson: getJson, postJson: postJson, postForm: postForm };
