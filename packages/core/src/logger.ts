import type { Logger } from 'matrix-js-sdk/lib/logger.js'

export type LogLevel = 'silent' | 'error' | 'warn' | 'info' | 'debug'

const ORDER: Record<LogLevel, number> = { silent: 0, error: 1, warn: 2, info: 3, debug: 4 }

/** A matrix-js-sdk Logger that drops everything below `level`. */
export function createLogger(level: LogLevel, namespace = 'heard'): Logger {
  const enabled = (want: LogLevel): boolean => ORDER[want] <= ORDER[level]
  const prefix = `[${namespace}]`
  const logger: Logger = {
    trace: (...msg) => enabled('debug') && console.debug(prefix, ...msg),
    debug: (...msg) => enabled('debug') && console.debug(prefix, ...msg),
    info: (...msg) => enabled('info') && console.info(prefix, ...msg),
    warn: (...msg) => enabled('warn') && console.warn(prefix, ...msg),
    error: (...msg) => enabled('error') && console.error(prefix, ...msg),
    getChild: (child) => createLogger(level, `${namespace}:${child}`),
  }
  return logger
}
