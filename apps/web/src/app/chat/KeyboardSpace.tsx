'use client';
import { useEffect } from 'react';

/** Less than this is a browser bar that comes and goes, not a keyboard. */
const KEYBOARD_MIN_PX = 120;

/**
 * A phone's keyboard covers the page without making it smaller, so the input at the
 * bottom could end up below it. This tells the styles of the chat page (`globals.css`)
 * which part is really visible.
 */
export function KeyboardSpace() {
  useEffect(() => {
    const view = window.visualViewport;
    if (!view) return;
    const root = document.documentElement;
    const clear = () => {
      root.style.removeProperty('--visible-top');
      root.style.removeProperty('--visible-height');
      delete root.dataset.keyboard;
    };
    const measure = () => {
      // Zoomed in, the visible part is small for another reason.
      const open = view.scale < 1.05 && window.innerHeight - view.height > KEYBOARD_MIN_PX;
      if (!open) return clear();
      root.style.setProperty('--visible-top', `${view.offsetTop}px`);
      root.style.setProperty('--visible-height', `${view.height}px`);
      root.dataset.keyboard = '';
    };
    measure();
    view.addEventListener('resize', measure);
    view.addEventListener('scroll', measure);
    return () => {
      view.removeEventListener('resize', measure);
      view.removeEventListener('scroll', measure);
      clear();
    };
  }, []);
  return null;
}
