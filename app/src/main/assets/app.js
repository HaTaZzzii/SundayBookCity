'use strict';
const pages = {};
const logo = 'logo.png';
const coverArt = 'cover.jpg';
let current = '';
let splashTimeout;

function ic(name, size = 20) {
    return '<svg aria-hidden="true" width="' + size + '" height="' + size +
        '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">' +
        (iconPaths[name] || '') + '</svg>';
}

function topbar(title, back, right = '') {
    return '<header class="topbar"><button class="back" aria-label="返回" onclick="go(\'' +
        back + '\')">' + ic('chevron-left', 23) + '</button><strong>' + title +
        '</strong><span>' + right + '</span></header>';
}

function tabs(active) {
    const items = [['home','library-big','书架'], ['discover','compass','选读'], ['studio','square-pen','写作'], ['friends','messages-square','好友'], ['me','user-round','我的']];
    return '<nav class="tabbar" aria-label="底部导航">' + items.map(([id, icon, title]) =>
        '<button ' + (id===active?'aria-current="page" ':'') + 'class="' + (id === active ? 'active' : '') + '" onclick="go(\'' + id +
        '\')">' + ic(icon,23) + title + (id==='friends' ? '<small class="soTabCount" hidden></small>' : '') + '</button>').join('') + '</nav>';
}

// Sample rendered colors instead of keeping a second theme palette in Android.
// Hidden controls expose the page itself, including the area around a cutout.
let wkSurfaceObserver;
function wkBindSurface(screen) {
    if (!Android.setReadingSurface) {
        Android.setBarsDark?.(Boolean(screen.querySelector('.rdReading.rdDark,.rdPanel.rdDark')));
        return;
    }
    wkSurfaceObserver?.disconnect();
    wkSurfaceObserver = null;
    const root = screen.querySelector('.rdReading,.rdPanel,.wrShelfReader,.wrDraftPreview,.wrDesk');
    const rgb = color => color.match(/\d+/g).slice(0,3).reduce((n,c) => 256*n + Number(c), 0);
    if (!root) {
        document.documentElement.style.backgroundColor = document.body.style.backgroundColor = screen.style.backgroundColor = '';
        const color = rgb(getComputedStyle(screen).backgroundColor);
        Android.setReadingSurface(color, color, color, false);
        return;
    }
    const update = () => {
        const page = getComputedStyle(root.querySelector('.rdPageStage') || root).backgroundColor;
        document.documentElement.style.backgroundColor = document.body.style.backgroundColor = screen.style.backgroundColor = page;
        const edge = (node, fallback) => {
            if (!node) return fallback;
            const style = getComputedStyle(node);
            return style.display !== 'none' && style.backgroundColor.startsWith('rgb(') ? style.backgroundColor : fallback;
        };
        const base = edge(root, page);
        const top = edge(root.querySelector(':scope > .rdReadHead,:scope > .topbar'), base);
        const bottom = edge(root.querySelector('.wkListener') || root.querySelector(':scope > .rdReadFoot,:scope > .wrPreviewFoot'), base);
        Android.setReadingSurface(rgb(page), rgb(top), rgb(bottom), root.classList.contains('rdToolsHidden'));
    };
    update();
    // Toolbars and the player can open or close in place without a route change.
    wkSurfaceObserver = new MutationObserver(update);
    wkSurfaceObserver.observe(root, {attributes:true, attributeFilter:['class','style']});
}

const publicPages = new Set(['splash','login','register','recover','recoveryCode']);
function go(id) {
    if (!publicPages.has(id) && !acSessionActive()) id = 'login';
    if (!pages[id]) return;
    clearTimeout(splashTimeout);
    const screen = document.getElementById('screen');
    const previous = current;
    window.wkClosePicker?.(null,false);
    window.wkListenClose?.();
    if (previous === 'editor') window.wkAiTextLeave?.();
    window.wkReadingPage?.(id);
    current = id;
    if(screen.dataset) screen.dataset.page=id;
    screen.innerHTML = pages[id]();
    screen.scrollTop = 0;
    if (id === 'editor') {
        wrInitEditor();
        if (previous === 'preview' || previous.startsWith('paper')) wrRestorePreviewPlace();
    }
    if(id==='release')acCheckRelease();
    if(id==='inbox')acLoadInbox();
    if(id==='myTickets')wkLoadTickets();
    window.wkWeekendPage?.(id, previous);
    window.wkPaperAfter?.(id, previous);
    window.wkBackupPageChanged?.(id);
    window.rdAfterRender?.(id);
    window.arAfterRender?.(id);
    window.soAfterRender?.(id);
    window.pfAfterRender?.(id,previous);
    window.wkArtAfterRender?.(id,previous);
    wkBindSurface(screen);
    acVisit(id, previous);
}

function handleBack() {
    if (window.wkClosePicker?.()) return true;
    if (current.startsWith('paper') && window.wkPaperBack) { wkPaperBack(); return true; }
    if (window.soBack?.()) return true;
    if (window.wkListenClose?.()) return true;
    if (typeof wrBack === 'function' && wrBack(current)) return true;
    if (typeof rdBack === 'function' && rdBack(current)) return true;
    const back = document.querySelector('#screen .topbar .back, #screen .rdReadHead button:first-child');
    if (back) { back.click(); return true; }
    if (current === 'discover' || current === 'friends' || current === 'me' || current === 'studio' || current === 'recoveryCode') {go('home'); return true;}
    if (current === 'splash') {go(acSessionActive() ? 'home':'login'); return true;}
    return false;
}

// The OS can destroy this activity while its system document picker is visible.
function capturePicker(kind) {
    if(kind==='readingBackup')return window.wkCaptureBackup?.()||null;
    const profile = (!kind || kind === 'avatar') && window.pfCapturePicker?.();
    if (kind === 'avatar' || profile) return profile || null;
    const archive = kind !== 'cover' && window.arCapturePicker?.();
    if (archive) return archive;
    return {
        owner: acLocalKey('saf-owner'),
        library: acLocalKey('reader-library'),
        write: wrFileRequest ? { ...wrFileRequest } : null,
        bookId: wrBookId,
        chapterId: wrChapterId
    };
}

function resumePicker(context) {
    if(context?.readingBackup)return window.wkResumeBackup?.(context.readingBackup)===true;
    if (context?.profile) {
        return acSessionActive() && context.profile.owner === acLocalKey('reader-profile-v1') &&
            window.pfResumePicker?.(context) === true;
    }
    if (context?.archive) return window.arResumePicker?.(context) === true;
    if (!context || !acSessionActive() || context.owner !== acLocalKey('saf-owner')) return false;
    if (!context.write) return window.rdResumePicker?.(context.owner) !== false;
    if (context.write.owner !== acLocalKey(wrStorageKey)) return false;
    wrEnsureAccount();
    wrBookId = context.bookId;
    wrChapterId = context.chapterId;
    wrFileRequest = context.write;
    if (wrFileRequest.kind === 'characterImage') return window.wkArtResumeExport?.(wrFileRequest) === true;
    if (context.write.kind === 'cover') {
        wrCoverDraft = context.write.draft;
        go(wrCoverDraft.id ? 'editCover' : 'newBook');
        return true;
    }
    go(['txt','epub'].includes(context.write.kind) ? 'exportBook' : 'wrBackup');
    return true;
}
