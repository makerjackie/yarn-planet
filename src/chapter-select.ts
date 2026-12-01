import './chapter-select.css';
import { getLanguage, subscribeLanguage, type Language } from './i18n';

/** Chapter tabs on the title screen. Each chapter is its own page (chapter
 * one at `/`, chapter two at `/chapter2/`), so choosing the other chapter
 * navigates there; saves are separate and never touch each other. */

export type ChapterNumber = 1 | 2;

const LABELS: Record<Language, { label: string; chapters: [string, string][]; fresh: string }> = {
  zh: { label: '选择章节', chapters: [['第一章', '重新亮起来'], ['第二章', '云朵牧场']], fresh: '新' },
  'zh-Hant': { label: '選擇章節', chapters: [['第一章', '重新亮起來'], ['第二章', '雲朵牧場']], fresh: '新' },
  en: { label: 'Choose a chapter', chapters: [['Chapter 1', 'Lights Back On'], ['Chapter 2', 'The Cloud Pasture']], fresh: 'New' },
  ja: { label: '章をえらぶ', chapters: [['第一章', 'もういちど灯る'], ['第二章', 'くもの牧場']], fresh: 'NEW' },
  ko: { label: '장 선택', chapters: [['제1장', '다시 켜지다'], ['제2장', '구름 목장']], fresh: 'NEW' },
};
const PATHS: Record<ChapterNumber, string> = { 1: '/', 2: '/chapter2/' };

export function chapterPath(chapter: ChapterNumber): string {
  // keep ?online=… and other dev parameters when switching
  return PATHS[chapter] + location.search;
}

export function mountChapterSelect(current: ChapterNumber, root: ParentNode = document): HTMLElement | null {
  const actions = root.querySelector('.intro-actions');
  const begin = root.querySelector('.begin-button');
  if (!actions || !begin) return null;
  const nav = document.createElement('nav');
  nav.className = 'chapter-picker';
  const tabs = ([1, 2] as ChapterNumber[]).map(chapter => {
    const link = document.createElement('a');
    link.className = 'chapter-tab';
    link.href = chapterPath(chapter);
    link.dataset.chapter = String(chapter);
    if (chapter === current) { link.setAttribute('aria-current', 'page'); link.classList.add('current'); }
    link.addEventListener('click', event => {
      if (chapter === current) { event.preventDefault(); return; }
      nav.classList.add('leaving');
    });
    nav.append(link);
    return link;
  });
  const render = () => {
    const copy = LABELS[getLanguage()];
    nav.setAttribute('aria-label', copy.label);
    tabs.forEach((tab, index) => {
      const [short, name] = copy.chapters[index];
      tab.replaceChildren();
      const number = document.createElement('b');
      number.textContent = short;
      const title = document.createElement('span');
      title.textContent = name;
      tab.append(number, title);
      if (index === 1 && current !== 2) {
        const badge = document.createElement('i');
        badge.className = 'chapter-new';
        badge.textContent = copy.fresh;
        tab.append(badge);
      }
    });
  };
  render();
  subscribeLanguage(render);
  actions.insertBefore(nav, begin);
  return nav;
}
