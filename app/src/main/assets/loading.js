// Runs on older WebViews too, so a failed startup can show a recovery hint.
setTimeout(function () {
    var help = document.getElementById('webview-help');
    if (help) help.hidden = false;
}, 4500);
