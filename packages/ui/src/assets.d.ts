// Vite turns imported images into URLs.
declare module '*.svg' {
  const src: string;
  export default src;
}
