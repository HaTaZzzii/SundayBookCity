document.addEventListener('DOMContentLoaded', () => {
    go('splash');
    splashTimeout = setTimeout(() => go(acSessionActive() ? 'home' : 'login'), 850);
    Android.ready();
});
