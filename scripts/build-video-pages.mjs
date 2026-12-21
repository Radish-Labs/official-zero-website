import { mkdirSync,readFileSync,writeFileSync,unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {embedURL,esc,perPage,thumbnail,topics,validId,videoCard,videoDescription,watchPath,youtubeURL} from '../video-catalog.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const dist=join(root,'dist');
const site='https://zerofoods.id';
const snapshot=JSON.parse(readFileSync(join(root,'data/zero-videos.json'),'utf8'));
const videos=snapshot.videos;
if(!Array.isArray(videos) || snapshot.sourceCount!==videos.length || !videos.length
    || new Set(videos.map(v=>v.id)).size!==videos.length
    || videos.some(v=>!validId(v.id)||!v.title?.trim()||!Object.hasOwn(topics,v.topic)
       || (v.published && (!/^\d{4}-\d\d-\d\dT/.test(v.published)||Number.isNaN(Date.parse(v.published)))))) {
    throw new Error('Invalid or incomplete ZERO video catalog.');
}
const xml=value=>esc(value).replaceAll('&#39;','&apos;');
const absolute=value=>value.startsWith('/')?site+value:value;
const read=file=>readFileSync(join(dist,file),'utf8');
const write=(file,value)=>writeFileSync(join(dist,file),value);
const template=read('video-watch.html');
let library=read('zero-social/index.html');
if(!library.includes('<!-- ZERO_VIDEO_CARDS -->') || !library.includes('<!-- ZERO_VIDEO_LINKS -->')) {
    throw new Error('ZERO video server-rendered link slots are missing.');
}
library=library.replace('<!-- ZERO_VIDEO_CARDS -->',()=>videos.slice(0,perPage).map(v=>videoCard(v)).join('\n'));
library=library.replace('<!-- ZERO_VIDEO_LINKS -->',()=>videos.map(v=>`<li lang="id"><a href="${watchPath(v)}">${esc(v.title)}</a></li>`).join('\n'));
write('zero-social/index.html',library);
const directory=join(dist,'videos');
mkdirSync(directory,{recursive:true});
write('videos/index.html','<!doctype html><html lang="id"><head><meta charset="utf-8"><meta http-equiv="refresh" content="0; url=/zero-social/"><link rel="canonical" href="https://zerofoods.id/zero-social/"><title>Video ZERO</title></head><body><a href="/zero-social/">Video ZERO</a></body></html>');
const paths=new Set();
for(const video of videos){
    const target=watchPath(video);
    if(paths.has(target.toLowerCase()))throw new Error('Conflicting watch URLs');
    paths.add(target.toLowerCase());
    const canonical=site+target;
    const title=esc(video.title);
    const desc=videoDescription(video);
    const img=absolute(thumbnail(video));
    const player=embedURL(video);
    const stamp=video.published;
    const related=videos.filter(v=>v.id!==video.id && v.topic===video.topic).slice(0,3);
    const val={
        TITLE:title, DESCRIPTION:esc(desc), CANONICAL:esc(canonical), THUMBNAIL:esc(img),
        TOPIC:esc(topics[video.topic][1]), DATE:stamp?` · <time datetime="${esc(stamp)}">${new Intl.DateTimeFormat('id-ID',{dateStyle:'long',timeZone:'Asia/Jakarta'}).format(new Date(stamp))}</time>`:'',
        PLAYER_CLASS:video.short?'zero-watch-short':'',
        PLAYER:`<iframe src="${esc(player)}" title="${title}" allow="encrypted-media; picture-in-picture; fullscreen" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>`,
        YOUTUBE:esc(youtubeURL(video)), BODY:video.description?`<p class="zero-watch-description">${esc(video.description)}</p>`:'',
        // Use the article's exact configured YouTube upload, not the same-title Short.
        GUIDE:video.id==='TSZtQo9YELs'?'<p class="zero-watch-description"><a href="/articles/healthy-eating/makronutrisi-vs-mikronutrisi/">Baca panduan makronutrisi dan mikronutrisi</a></p>':'',
        RELATED:related.length?`<section class="zero-watch-related"><h2>Video terkait</h2><ul>${related.map(v=>`<li><a href="${watchPath(v)}">${esc(v.title)}</a></li>`).join('')}</ul></section>`:'',
    };
    val.BODY+=val.GUIDE;
    let html=template.replace(/@@([A-Z_]+)@@/g,(_,key)=>{
        if(!(key in val))throw new Error(`Unknown watch page token ${key}`);
        return val[key];
    });
    // uploadDate is required by Google for VideoObject. Do not guess it for older clips.
    const duration=Number.isInteger(video.duration)&&video.duration>0?`PT${video.duration}S`:undefined;
    if(stamp){
        const schema={'@context':'https://schema.org','@type':'VideoObject',name:video.title,description:desc,thumbnailUrl:img,uploadDate:stamp,duration,embedUrl:player,url:canonical};
        html=html.replace('<!-- ZERO_VIDEO_SCHEMA -->',()=>`<script type="application/ld+json">${JSON.stringify(schema).replaceAll('<','\\u003c')}</script>`);
    }
    mkdirSync(join(directory,video.id),{recursive:true});
    write(`videos/${video.id}/index.html`,html);
}
unlinkSync(join(dist,'video-watch.html'));
const sitemap=`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:video="http://www.google.com/schemas/sitemap-video/1.1">
${videos.map(v=>`  <url>
    <loc>${site}${watchPath(v)}</loc>
    <video:video>
      <video:thumbnail_loc>${xml(absolute(thumbnail(v)))}</video:thumbnail_loc>
      <video:title>${xml(v.title)}</video:title>
      <video:description>${xml(videoDescription(v))}</video:description>
      <video:player_loc>${xml(embedURL(v))}</video:player_loc>${v.published?`\n      <video:publication_date>${xml(v.published)}</video:publication_date>`:''}${Number.isInteger(v.duration)&&v.duration>=1&&v.duration<=28800?`\n      <video:duration>${v.duration}</video:duration>`:''}
    </video:video>
  </url>`).join('\n')}
</urlset>
`;
write('sitemap-videos.xml',sitemap);
const idx=read('sitemap.xml');
if(!idx.includes('</sitemapindex>')||idx.includes('sitemap-videos.xml')) throw new Error('Unexpected sitemap index structure');
write('sitemap.xml', idx.replace('</sitemapindex>',`  <sitemap><loc>${site}/sitemap-videos.xml</loc></sitemap>\n</sitemapindex>`));
console.log(`Generated ${videos.length} ZERO video pages and their video sitemap.`);
