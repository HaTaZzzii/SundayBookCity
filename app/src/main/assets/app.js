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
    const items = [['home','library','书架'], ['discover','compass','选读'], ['studio','notebook-pen','写作'], ['friends','message-square','好友'], ['me','user-round','我的']];
    return '<nav class="tabbar" aria-label="底部导航">' + items.map(([id, icon, title]) =>
        '<button ' + (id===active?'aria-current="page" ':'') + 'class="' + (id === active ? 'active' : '') + '" onclick="go(\'' + id +
        '\')">' + ic(icon,23) + title + (id==='friends' ? '<small class="soTabCount" hidden></small>' : '') + '</button>').join('') + '</nav>';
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
        if (previous === 'preview') wrRestorePreviewPlace();
    }
    if(id==='release')acCheckRelease();
    if(id==='inbox')acLoadInbox();
    if(id==='myTickets')wkLoadTickets();
    window.wkWeekendPage?.(id, previous);
    window.wkBackupPageChanged?.(id);
    window.rdAfterRender?.(id);
    window.arAfterRender?.(id);
    window.soAfterRender?.(id);
    window.pfAfterRender?.(id,previous);
    window.wkArtAfterRender?.(id,previous);
    const dark = Boolean(screen.querySelector('.rdReading.rdDark, .rdReading.dark, .rdReading.rdNight, .rdPanel.rdDark'));
    Android.setBarsDark(dark);
    acVisit(id, previous);
}

function handleBack() {
    if (window.wkClosePicker?.()) return true;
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
