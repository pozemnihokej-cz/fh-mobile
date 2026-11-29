/**
 * The real `@fh/ui` image fallback (spec-storage-image-size-for-avatars D5) for
 * tests that replace `@fh/ui` with a hand-written mock: spread it into the mock
 * so components that show storage images keep rendering them.
 */
export { useImageFallback } from '../../../../packages/ui/src/image/useImageFallback';
export { StorageAvatar } from '../../../../packages/ui/src/image/StorageAvatar';
