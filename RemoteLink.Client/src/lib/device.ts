export const isPhone = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);

/** True when the main input is a finger. */
export const isTouch = matchMedia('(pointer: coarse)').matches;
