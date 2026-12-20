export const cppSymbol = /^(?:Eigen::(?:[a-zA-Z_]\w{0,127}::)?)?[a-zA-Z_]\w{0,127}$/u;

// Read only bounded header candidates. Never run a project's compiler or scan its directories.
export const cppDefinition = String.raw`import os, re, stat, sys
source, name = (sys.stdin.buffer.readline().rstrip(b"\n") for _ in range(2))
base = os.path.dirname(source)
def read(path):
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW | os.O_NOCTTY)
        with os.fdopen(fd, "rb") as f:
            info = os.fstat(fd)
            if stat.S_ISREG(info.st_mode) and info.st_size <= 1048576:
                return f.read(1048576)
    except OSError:
        pass
    return b""
def emit(path, data, number):
    sys.stdout.buffer.write(str(number).encode() + b"\nf" + path + b"\0" + data)
    sys.exit(0)

def eigen_headers(owner, symbol):
    matrix = rb"(Matrix|Vector|RowVector)(?:[2-4X](?:c?[df]|i))?"
    if owner:
        method = rb"^[a-zA-Z_][\w:<>,*& \t]*[\s&*:]" + symbol + rb"\s*\("
        if re.fullmatch(matrix, owner):
            for header in (b"PlainObjectBase", b"Matrix", b"MatrixBase", b"BooleanRedux", b"DenseBase", b"EigenBase"):
                yield b"Core/" + header + b".h", method
        elif owner.endswith(b"EigenSolver"):
            yield b"Eigenvalues/" + owner + b".h", method
        return
    alias = re.fullmatch(matrix, symbol)
    if alias and symbol != b"Matrix":
        # MatrixXd and VectorXd are produced by token-pasting macros, not literal declarations.
        yield b"Core/Matrix.h", rb"^typedef\s+Matrix<[^;]+>\s+" + alias[1] + rb"##SizeSuffix##TypeSuffix"
    category = b"Eigenvalues/" if symbol.endswith(b"EigenSolver") else b"Core/"
    yield category + symbol + b".h", rb"^(?:template\s*<[^>]+>\s*)?(?:class|struct)\s+" + symbol + rb"\b(?!\s*;)"
    yield b"Core/util/Constants.h", rb"^" + symbol + rb"\s*(?:=|,|$)"

files = {source: read(source)}
if name.startswith(b"Eigen::"):
    if not files[source] or not re.search(rb'^[ \t]*#[ \t]*include[ \t]*[<"]Eigen/', files[source], re.M):
        sys.exit(0)
    _, *owners, symbol = name.split(b"::")
    project = os.path.realpath(base)
    if os.path.basename(project) in (b"src", b"source", b"include"):
        project = os.path.dirname(project)
    roots = [os.path.join(project, sub) for sub in (b"third_party/Eigen", b"third_party/eigen/Eigen", b"include/Eigen", b"Eigen")]
    roots.extend([b"/usr/local/include/eigen3/Eigen", b"/usr/include/eigen3/Eigen"])
    for root in roots:
        if os.path.realpath(root) != root or not os.path.isfile(os.path.join(root, b"Core")):
            continue
        for header, pattern in eigen_headers(owners[0] if owners else None, symbol):
            path = os.path.join(root, b"src", header)
            if os.path.realpath(path) != path:
                continue
            data = read(path)
            match = re.compile(pattern)
            for number, line in enumerate(data.splitlines(), 1):
                if match.match(line.strip()):
                    emit(path, data, number)
        break
    sys.exit(0)

roots = [os.path.realpath(base)]
if os.path.basename(roots[0]) in (b"src", b"source"):
    roots.append(os.path.join(os.path.dirname(roots[0]), b"include"))
queue = [(source, 0)]
remaining = 64
include = re.compile(rb'^[ \t]*#[ \t]*include[ \t]*"([\w.+/-]{1,512})"', re.M)
for parent, depth in queue:
    if depth == 3 or len(files) >= 17 or not remaining:
        break
    for match in include.finditer(files[parent]):
        if not remaining:
            break
        remaining -= 1
        header = match[1]
        if header.startswith(b"/") or b".." in header.split(b"/"):
            continue
        for directory in dict.fromkeys([os.path.dirname(parent), *roots]):
            path = os.path.normpath(os.path.join(directory, header))
            if path in files:
                break
            real = os.path.realpath(path)
            if not any(os.path.commonpath([root, real]) == root for root in roots):
                continue
            data = read(path)
            if data:
                files[path] = data
                queue.append((path, depth + 1))
                break
        if len(files) >= 17:
            break
symbol = re.escape(name)
decl = re.compile(rb"^(?:(?:class|struct|enum|union|using|namespace)\s+" + symbol + rb"\b|(?:[\w:<>,*&~]+\s+)+(?:\w+::)*" + symbol + rb"\s*\()")
hits = []
for path, data in files.items():
    if name not in data or b"\0" in data:
        continue
    for number, line in enumerate(data.split(b"\n"), 1):
        line = line.strip()
        if name not in line or re.match(rb"(?:return|throw|new|if|while|else|for|case|delete)\b", line):
            continue
        if decl.match(line):
            hits.append((path, number, b"{" in line))
definitions = [hit for hit in hits if hit[2]]
if len(definitions or hits) != 1:
    sys.exit(0)
path, number, _ = (definitions or hits)[0]
emit(path, files[path], number)`;
