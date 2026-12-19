// One primary gesture. Cell 1 is the last move, cell 2 the release. Zero denotes no selection.
let dragging = false;
let selected = 0;
let copied = 0;
let released = false;
let automatic = false;
let interrupted = false;
let kitty = false;
let keyHandled = false;
let localCopy = false;
let forwarded = false;
let pending = false;
let sent = false;
let approved = false;

export const enable = () => {
  if (!dragging && !released) automatic = true;
};
export const press = () => {
  if (!released && !keyHandled) dragging = true;
};
export const move = () => {
  if (dragging) selected = 1;
};
export const otherButton = () => {
  if (dragging) interrupted = true;
};
export const release = () => {
  if (dragging) {
    selected = 2;
    dragging = false;
    released = true;
    if (automatic) copied = selected;
  }
};
export const copyKey = () => {
  if (!dragging && !keyHandled) {
    keyHandled = true;
    if (released) {
      copied = selected;
      localCopy = true;
    } else if (kitty) forwarded = true;
  }
};
export const enableKitty = () => {
  if (!keyHandled) kitty = true;
};
export const unsafeDropOrPaste = () => {
  if (!sent) pending = true;
};
export const cancel = () => {
  pending = false;
};
export const confirm = () => {
  if (pending) {
    pending = false;
    approved = true;
    sent = true;
  }
};
export const otherReleaseKeepsDrag = () => !interrupted || released || dragging;
export const keyOwner = () => !keyHandled || (localCopy === released && forwarded === (kitty && !released));
export const onlyFinalSelection = () => copied === 0 || (released && copied === 2);
export const automaticReleaseCopies = () => !released || !automatic || copied === 2;
export const noImplicitSubmit = () => !sent || (approved && !pending);
