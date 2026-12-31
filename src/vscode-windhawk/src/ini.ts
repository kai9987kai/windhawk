import * as fs from 'fs';
import * as ini from 'ini-win';

type FsExtLike = {
	flockSync(fd: number, flags: 'sh' | 'ex' | 'un'): void;
};

const fsExt = loadFsExt();

export type iniValue = {
	[key: string]: {
		[key: string]: string
	}
};

function withLockedFile<T>(filePath: string, mode: 'sh' | 'ex', use: (fd: number) => T) {
	// Opening with 'w' would truncate a settings file before obtaining its lock.
	const fd = fs.openSync(filePath, mode === 'sh' ? 'r' : fs.constants.O_CREAT | fs.constants.O_RDWR);
	try {
		fsExt.flockSync(fd, mode);
		try {
			return use(fd);
		} finally {
			fsExt.flockSync(fd, 'un');
		}
	} finally {
		fs.closeSync(fd);
	}
}

export function fromFile(filePath: string) {
	const buffer = withLockedFile(filePath, 'sh', fd => fs.readFileSync(fd));

	let contents: string;
	if (buffer[0] === 0xFF && buffer[1] === 0xFE) {
		contents = buffer.slice(2).toString('utf16le');
	} else {
		contents = buffer.toString('utf8');
	}

	const parsed = ini.parse(contents);

	const result: iniValue = {};
	for (const [sectionName, section] of Object.entries(parsed)) {
		for (const [key, value] of Object.entries(section)) {
			if (typeof value === 'string') {
				result[sectionName] = result[sectionName] || {};
				result[sectionName][key] = value;
			}
		}
	}

	return result;
}

export function fromFileOrDefault(filePath: string, defaultValue: iniValue = {}) {
	try {
		return fromFile(filePath);
	} catch (e) {
		// Ignore if file doesn't exist.
		if (e.code !== 'ENOENT') {
			throw e;
		}
		return defaultValue;
	}
}

export function toFile(filePath: string, value: iniValue) {
	const buffer = Buffer.from('\uFEFF' + ini.stringify(value), 'utf16le');
	withLockedFile(filePath, 'ex', fd => {
		fs.writeFileSync(fd, buffer);
		fs.ftruncateSync(fd, buffer.length);
	});
}

function loadFsExt(): FsExtLike {
	try {
		// Webpack maps this optional dependency to the packaged native binding.
		// A deferred require keeps source-only development usable without a compiler.
		// eslint-disable-next-line @typescript-eslint/no-require-imports
		return require('fs-ext') as FsExtLike;
	} catch (e) {
		console.warn('fs-ext is unavailable, falling back to unlocked INI access:', e);
		return {
			flockSync: () => undefined,
		};
	}
}
