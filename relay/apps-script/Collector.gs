/**
 * AdaptiveInfo Collector bridge (Google Apps Script).
 *
 * Your hourly ChatGPT scheduled task writes your watch's knowledge as JSON into a private Google Doc.
 * This script runs under your own Google account, reads that Doc every 10 minutes and, when it has
 * changed, sends it to your AdaptiveInfo relay. Your Google sign-in never leaves Google, and the Doc
 * stays private.
 *
 * Setup (once):
 *   1. script.google.com, New project, paste this file in place of Code.gs, save.
 *   2. Fill in DOC_ID and INGEST_URL just below, inside the quotes:
 *        DOC_ID      the Doc's id (the long part of its URL between /d/ and /edit)
 *        INGEST_URL  the "Collector link" from the watchface settings (…/ingest/…). It is a password.
 *      (Or leave them empty and add them under Project Settings, Script properties, with these names.)
 *   3. Select the function "install" and press Run. Allow access when Google asks. Google words it as
 *      access to your Google Docs (Apps Script has no read-only wording for this), contacting an
 *      external service (your relay) and running on a schedule. This script only reads the one Doc
 *      named in DOC_ID.
 *   4. "sync" now runs every 10 minutes. Executions (the list icon) shows each run.
 */

var DOC_ID = '';
var INGEST_URL = '';

function sync() {
  var props = PropertiesService.getScriptProperties();
  var docId = DOC_ID || props.getProperty('DOC_ID'), url = INGEST_URL || props.getProperty('INGEST_URL');
  if (!docId || !url) throw new Error('Fill in DOC_ID and INGEST_URL at the top of the script');

  var text = DocumentApp.openById(docId).getBody().getText();
  var hash = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8));
  if (hash === props.getProperty('LAST_SENT')) { console.log('No change since the last run'); return; }

  var res = UrlFetchApp.fetch(url, {
    method: 'post', contentType: 'text/plain; charset=utf-8', payload: text,
    headers: { 'X-Collector': 'ChatGPT' }, muteHttpExceptions: true
  });
  var code = res.getResponseCode(), body = res.getContentText().slice(0, 500);
  if (code === 200) {
    props.setProperty('LAST_SENT', hash);
    console.log('Sent: ' + body);
  } else if (code === 400) {
    // Usually the Doc is mid-write or not JSON yet: try again next run without failing loudly.
    console.warn('The relay could not read the Doc (' + body + '); trying again next run');
  } else {
    throw new Error('Relay answered HTTP ' + code + ': ' + body);
  }
}

function install() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'sync') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('sync').timeBased().everyMinutes(10).create();
  sync();
}
