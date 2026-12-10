// XMLHttpRequest only: iOS PebbleKit JS has no fetch(). Timeouts by hand (no xhr.timeout there).

function request(method, url, opts) {
  opts = opts || {};
  return new Promise(function (resolve, reject) {
    var xhr = new XMLHttpRequest();
    var done = false;
    var timer = setTimeout(function () {
      if (done) return;
      done = true;
      try { xhr.abort(); } catch (e) {}
      reject(new Error('timeout ' + url.split('?')[0]));
    }, opts.timeoutMs || 20000);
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
      reject(new Error('network error ' + url.split('?')[0]));
    };
    xhr.send(opts.body == null ? null : opts.body);
  });
}

function getJson(url, opts) { return request('GET', url, opts); }

function postJson(url, body, opts) {
  opts = opts || {};
  var headers = opts.headers || {};
  headers['Content-Type'] = 'application/json';
  return request('POST', url, { headers: headers, body: JSON.stringify(body), timeoutMs: opts.timeoutMs });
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
