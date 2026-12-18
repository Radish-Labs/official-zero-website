import './zero-videos.css';
import snapshot from './data/zero-videos.json';
import {matchingVideos,perPage,videoCard} from './video-catalog.mjs';

const form = document.querySelector('#zero-video-controls');
if (form) {
    const cards = document.querySelector('#zero-video-results');
    const status = document.querySelector('#zero-video-status');
    const more = document.querySelector('#zero-video-more');
    const reset = document.querySelector('#zero-video-reset');
    const [search, topic, sort] = ['q','topic','sort'].map(name=>form.elements.namedItem(name));
    let limit=perPage;
    const getLanguage=()=>document.documentElement.lang==='id'?'id':'en';
    function render({focusNew=false}={}) {
        const lang=getLanguage();
        const list=matchingVideos(snapshot.videos,{query:search.value,topic:topic.value,sort:sort.value});
        const count=Math.min(limit,list.length);
        cards.innerHTML=list.slice(0,count).map(video=>videoCard(video,lang)).join('');
        const number = n => new Intl.NumberFormat(lang==='id'?'id-ID':'en').format(n);
        status.textContent=!count ? (lang==='id'?'Tidak ada video yang cocok.':'No matching videos.')
            : (lang==='id'?`${number(count)} dari ${number(list.length)} video`:`${number(count)} of ${number(list.length)} videos`);
        more.hidden=count>=list.length;
        reset.hidden=!search.value&&!topic.value && sort.value==='newest';
        if(focusNew)cards.querySelectorAll('article .zero-video-trigger')[Math.max(0,limit-perPage)]?.focus({preventScroll:true});
    }
    function refresh() { limit=perPage; render(); }
    search.addEventListener('input',refresh);
    topic.addEventListener('change',refresh);
    sort.addEventListener('change',refresh);
    form.addEventListener('submit',event=>event.preventDefault());
    more.addEventListener('click',()=>{limit+=perPage;render({focusNew:true});});
    reset.addEventListener('click',()=>{form.reset();refresh();search.focus();});
    window.addEventListener('zero-language-change',()=>render());
    form.hidden=false;
    render();
}
