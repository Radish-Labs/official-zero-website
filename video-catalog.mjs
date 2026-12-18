export const channelVideos = 'https://www.youtube.com/@zerofoods.id.official';
export const perPage = 12;
export const topics = {
    recipes: ['Recipes', 'Resep'],
    'food-tests': ['Food tests', 'Tes makanan'],
    'drink-tests': ['Drink tests', 'Tes minuman'],
    education: ['Health & CGM', 'Kesehatan & CGM'],
    products: ['ZERO products', 'Produk ZERO'],
    behind: ['Behind the scenes', 'Di balik layar'],
    other: ['Other videos', 'Video lainnya'],
};
export const validId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{11}$/.test(id);
export const watchPath = video => `/videos/${video.id}/`;
export const youtubeURL = video => `https://www.youtube.com/watch?v=${video.id}`;
export const embedURL = video => `https://www.youtube-nocookie.com/embed/${video.id}?playsinline=1&rel=0`;
const localThumbnails = new Set(['q31ZNvUymoA','6qMTgKvtpsA','nLtZ5mroPCE','bfbs8nuAeLM','j4u_tEgGz0I','nFG5mGrHT6c']);
export const thumbnail = video => localThumbnails.has(video.id) ? `/video-thumbnails/${video.id}.jpg` : `https://i.ytimg.com/vi/${video.id}/hqdefault.jpg`;
export const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const normalized = text => String(text ?? '').toLowerCase().normalize('NFKD').replace(/\p{Diacritic}/gu,'').replace(/[^a-z0-9]+/g, ' ').trim();
const searchValues = new WeakMap();
export const videoDescription = video => video.description || `Tonton “${video.title}” dari Zero Foods Indonesia.`;
export const matchingVideos = (videos,{query='',topic='',sort='newest'}={}) => {
    const terms=normalized(query).split(' ').filter(Boolean);
    const result=videos.filter(video => {
        if(topic && video.topic!==topic) return false;
        if(!searchValues.has(video)) searchValues.set(video,normalized([video.title,video.description,...(topics[video.topic] || [])].join(' ')));
        return terms.every(term=>searchValues.get(video).includes(term));
    });
    if(sort==='popular') result.sort((a,b)=>(b.views ?? -1)-(a.views ?? -1));
    return result;
};
export const durationLabel = seconds => {
    if(!Number.isInteger(seconds) || seconds <= 0) return '';
    const min=Math.floor(seconds/60), sec=String(seconds%60).padStart(2,'0');
    return min>=60 ? `${Math.floor(min/60)}:${String(min%60).padStart(2,'0')}:${sec}` : `${min}:${sec}`;
};
export function videoCard(v, lang='en') {
    const title=esc(v.title), time=durationLabel(v.duration), path=watchPath(v);
    const id=lang==='id';
    const views=Number.isFinite(v.views) ? `${new Intl.NumberFormat(id?'id-ID':'en',{notation:'compact',maximumFractionDigits:1}).format(v.views)} ${id?'tayangan':'views'}` : '';
    return `<article class="zero-video-card">
        <a class="zero-video-trigger" href="${path}" aria-label="${id?'Buka video':'Open video'}: ${title}">
            <img src="${thumbnail(v)}" alt="" width="480" height="360" loading="lazy" decoding="async" referrerpolicy="no-referrer">
            <span class="zero-video-play" aria-hidden="true"></span>${time ? `<span class="zero-video-time">${time}</span>`:''}
        </a>
        <h3 lang="id"><a href="${path}">${title}</a></h3>
        <p>${esc(topics[v.topic][id?1:0])}${views?` <span aria-hidden="true">·</span> ${esc(views)}`:''}</p>
    </article>`;
}
