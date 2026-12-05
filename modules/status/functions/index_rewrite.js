function handler(event) {
  var request = event.request;
  var uri = request.uri;
  if (uri === '${path_prefix}' || uri === '${path_prefix}/') {
    request.uri = '${path_prefix}/index.html';
  }
  return request;
}
