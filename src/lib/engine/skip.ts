/**
 * Files that are never sent to a model: generated output, dependency locks,
 * binaries, and anything whose whole purpose is to hold secrets. Returns the
 * reason, which is shown in the review, or null when the file is reviewed.
 */
const LOCKS = new Set([
  "package-lock.json", "pnpm-lock.yaml", "yarn.lock", "bun.lockb", "poetry.lock", "pipfile.lock", "uv.lock",
  "cargo.lock", "composer.lock", "gemfile.lock", "go.sum", "podfile.lock", "packages.lock.json",
]);
const SECRET_FILE = /(^|\/)(\.env(\..*)?|.*\.(pem|key|p12|pfx|jks|keystore)|id_rsa|id_ed25519|credentials\.json|service[-_]?account.*\.json)$/i;
const GENERATED_DIR = /(^|\/)(node_modules|vendor|dist|build|out|coverage|\.next|\.expo|__pycache__|\.venv|venv|\.npm-cache|Pods)\//;
const GENERATED_FILE = /(\.min\.(js|css)|\.map|\.snap|\.pb\.go|_pb2\.py|\.generated\.[a-z]+|\.g\.dart)$/i;
const BINARY = /\.(png|jpe?g|gif|webp|ico|bmp|tiff?|svgz|pdf|zip|gz|tgz|bz2|7z|rar|jar|war|apk|aab|ipa|exe|dll|so|dylib|bin|wasm|mp3|mp4|mov|avi|wav|ogg|opus|webm|woff2?|ttf|otf|eot|psd|sketch|fig|pyc|class|o|a)$/i;

export function skipReason(path: string, opts: { binary?: boolean } = {}): string | null {
  const name = path.split("/").pop()?.toLowerCase() ?? "";
  if (SECRET_FILE.test(path)) return "may hold secrets";
  if (LOCKS.has(name)) return "lock file";
  if (GENERATED_DIR.test(path)) return "generated or vendored";
  if (GENERATED_FILE.test(path)) return "generated";
  if (opts.binary || BINARY.test(path)) return "binary";
  return null;
}
