document.addEventListener('DOMContentLoaded', () => {
    // The opening scene is already in index.html. Bind it without replacing its DOM.
    const scene = document.querySelector('#screen > .ac-splash');
    if (scene) {
        current = 'splash';
        const enter = () => {
            if (current === 'splash' && scene.isConnected) go(acSessionActive() ? 'home' : 'login');
        };
        scene.addEventListener('click', enter, {once:true});
        splashTimeout = setTimeout(enter, 850);
    }
    // This can restore a pending system picker. Its destination takes precedence.
    Android.ready();
});
