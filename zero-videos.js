import './zero-videos.css';

const player = document.querySelector('#zero-video-player');
if (player?.showModal) {
    const screen = player.querySelector('.zero-video-player-screen');
    const title = player.querySelector('h2');
    const original = player.querySelector('.zero-video-original');
    let trigger = null;

    document.querySelectorAll('[data-zero-video]').forEach(link => {
        link.addEventListener('click', event => {
            const id = link.dataset.zeroVideo;
            if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey
                || !/^[A-Za-z0-9_-]{11}$/.test(id)) return;
            event.preventDefault();
            trigger = link;
            title.textContent = link.closest('article').querySelector('h3').textContent;
            original.href = link.href;
            const iframe = document.createElement('iframe');
            iframe.title = title.textContent;
            iframe.src = `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&playsinline=1&rel=0`;
            iframe.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
            iframe.allowFullscreen = true;
            iframe.referrerPolicy = 'strict-origin-when-cross-origin';
            screen.replaceChildren(iframe);
            player.showModal();
        });
    });
    player.addEventListener('close', () => {
        screen.replaceChildren();
        trigger?.focus();
    });
    player.addEventListener('click', event => {
        if (event.target === player) player.close();
    });
}
