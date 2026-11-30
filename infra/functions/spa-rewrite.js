// T43: CloudFront Function (cloudfront-js-2.0) on the app's default behaviour, viewer request. The app is a
// single-page app with client-side routes (specs/09-ui.md), so a path whose last segment has no file extension is
// served the app's /index.html; files (assets/*.js, *.css, index.html) are served as they are. A function rather
// than custom error responses, which would apply to the whole distribution and turn the API's 403 and 404 into the
// app's page. /v1/* and /health never reach it: their own behaviours go to the API. Tests: spa-rewrite.test.mjs.
function handler(event) {
  var request = event.request;
  var last = request.uri.substring(request.uri.lastIndexOf("/") + 1);
  if (last.indexOf(".") === -1) {
    request.uri = "/index.html";
  }
  return request;
}
