// UpdateWatch (apps/desktop/src/main/updater.ts) driven by electron-updater's events. A finished download is checked
// against its signed checksums asynchronously before it is staged; an error is emitted only while a check or a
// download is in flight. status: 0 idle, 1 checking, 2 current, 3 downloading, 4 ready, 5 failed.
let status = 0;
let checks = 0;
let downloading = false;
let verifying = false;
let staged = false;
let installing = false;
let installs = 0;

export const check = () => {
  if (status !== 1 && status !== 3 && status !== 4 && checks < 3) {
    status = 1;
    checks += 1;
  }
};
export const notAvailable = () => {
  if (status === 1) status = 2;
};
export const available = () => {
  if (status === 1) {
    status = 3;
    downloading = true;
  }
};
export const belowFloor = () => {
  if (status === 1) status = 5;
};
// The stall timer fails the line; electron-updater keeps the transfer, which may still finish.
export const stall = () => {
  if (status === 3 && downloading) status = 5;
};
export const downloaded = () => {
  if (downloading && !verifying) {
    downloading = false;
    if (status !== 4) verifying = true;
  }
};
export const error = () => {
  if (status === 1 || (status === 3 && downloading)) {
    status = 5;
    downloading = false;
  }
};
export const verified = () => {
  if (verifying) {
    verifying = false;
    staged = true;
    status = 4;
  }
};
export const verifyFailed = () => {
  if (verifying) {
    verifying = false;
    status = 5;
  }
};
export const restartToUpdate = () => {
  if (status === 4 && !installing) {
    installing = true;
    installs += 1;
  }
};
export const quitting = () => {
  if (status === 4 && !installing) {
    installing = true;
    installs += 1;
  }
};

export const installsAtMostOnce = () => installs <= 1;
export const readyOnlyWhenStaged = () => status !== 4 || staged;
export const stagedReleaseStaysOffered = () => !staged || status === 4;
