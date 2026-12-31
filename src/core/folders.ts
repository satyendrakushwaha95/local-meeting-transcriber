import path from 'node:path';

/** The last argument is only for tests, which check the rules of Windows on every system. */
export function isInside(folder: string, parent: string, { relative, sep, isAbsolute }: path.PlatformPath = path): boolean {
  const way = relative(parent, folder);
  return way !== '..' && !way.startsWith(`..${sep}`) && !isAbsolute(way);
}

/** True when OneDrive uploads what is in this folder. */
export function inOneDrive(folder: string, env: Record<string, string | undefined> = process.env, system: path.PlatformPath = path): boolean {
  if (/\/Library\/CloudStorage\/OneDrive[^/]*(\/|$)/.test(folder)) return true; // a Mac has no variables for it, but a fixed place
  return [env['OneDrive'], env['OneDriveConsumer'], env['OneDriveCommercial']].some((root) => !!root && isInside(folder, root, system));
}
