import { elementEnd, replaceOnce } from './html.mjs';

const PICTURE = 'https://images.rbxcdn.com/98d711725b1a4e84666b34315d5454f0.jpg';
const START = (id, style) => `<a id=${id} class="studio-launch ${style}" href=/places/create> Start Creating </a>`;

export function createContent(content) {
  let s = content;
  const cut = (opening) => {
    const at = s.indexOf(opening);
    if (at < 0) throw new Error(`pattern not found: ${opening}`);
    s = s.slice(0, at) + s.slice(elementEnd(s, at));
  };
  for (const gone of ['<div id=scroll-to-top-btn', '<div class=header-video-container', '<div class=no-download-btn', '<div class="no-download-btn center"', '<div class=testimonials-container', '<div class=wiki-container']) cut(gone);
  cut('<div class=platform-icons');
  s = replaceOnce(s, /<button id=(launch-button-top) class="studio-launch ([^"]*)"[^>]*>[\s\S]*?<\/button>/, (m, id, style) => START(id, style), 'top button');
  s = replaceOnce(s, /<button id=(launch-button-bottom) class="studio-launch ([^"]*)"[^>]*>[\s\S]*?<\/button>/, (m, id, style) => START(id, style), 'bottom button');
  s = replaceOnce(s, /<a id=dev-page-link class=link href="[^"]*"/, '<a id=dev-page-link class=link href=/develop', 'manage link');
  s = replaceOnce(s, /<div class=studio-header-variation>[\s\S]*?<\/div>/, '', 'studio logo');
  s = replaceOnce(s, /With our FREE and immersive creation engine/, 'Upload a place and play it right in your browser', 'subtitle');
  s = replaceOnce(s, /Roblox Studio lets you create anything[^<]*/, 'Upload your place file and release it with one click. Anyone on Roblox can play it in the browser, on a computer or a phone', 'first text');
  s = replaceOnce(s, /Reach Millions of Players/, 'Create With Friends', 'second title');
  s = replaceOnce(s, /Connect with a massive audience[^<]*/, 'Share your games with the community, play them together and build your own group of fans', 'second text');
  s = replaceOnce(s, /Earn Serious Cash(?=<\/h3>)/, 'Earn Robux', 'third title');
  s = replaceOnce(s, /Creators like you are getting paid[^<]*/, 'Sell game passes in your games, and shirts, pants and T-shirts in the catalog', 'third text');
  s = replaceOnce(s, /<div class=header-bg-variation>/, `<div class=header-bg-variation style="background:linear-gradient(rgba(0,40,80,.55),rgba(0,40,80,.55)),url(${PICTURE}) center 32%/cover">`, 'header picture');
  s = replaceOnce(s, /<div class=footer-bg>/, '<div class=footer-bg style="background:#0074bd">', 'footer picture');
  return replaceOnce(s, /Roblox Studio is FREE! Try it out today!/, 'Creating is FREE! Try it out today!', 'footer title');
}
