import { useEffect } from 'react';
import { isTouch } from './device';

/**
 * Keeps --app-height equal to the part of the page that is really visible. iOS slides the page up behind
 * its keyboard instead of resizing it, which would otherwise hide the header and the message box.
 */
export function useAppHeight() {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const root = document.documentElement;
    const update = () => {
      if (viewport.scale > 1.01) return; // pinch-zoomed page, not a keyboard
      root.style.setProperty('--app-height', `${viewport.height}px`);
      root.style.setProperty('--app-top', `${viewport.offsetTop}px`);
      const typing = document.activeElement?.matches('input, textarea') ?? false;
      root.toggleAttribute('data-keyboard', isTouch && typing && viewport.height < screen.height * 0.7);
    };
    update();
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    return () => {
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
    };
  }, []);
}
