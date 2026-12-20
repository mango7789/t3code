import type { SyntaxNode } from "@lezer/common";
import { parser } from "@lezer/cpp";
import type { DefinitionPosition } from "./definitionLinks";

const scopes = new Set([
  "Program",
  "CompoundStatement",
  "ForStatement",
  "ForRangeLoop",
  "IfStatement",
  "WhileStatement",
  "SwitchStatement",
  "FunctionDefinition",
  "LambdaExpression",
  "FieldDeclarationList",
]);

function declarationScope(identifier: SyntaxNode, contents: string) {
  let node = identifier;
  while (
    node.parent &&
    /^(?:Pointer|Reference|Init|Array|Function)Declarator$/.test(node.parent.name)
  ) {
    if (
      node.parent.firstChild?.from !== node.from &&
      !["PointerDeclarator", "ReferenceDeclarator"].includes(node.parent.name)
    )
      return;
    node = node.parent;
  }
  const owner = node.parent;
  if (!owner) return;
  if (
    identifier.name === "TypeIdentifier" &&
    !owner.name.endsWith("Specifier") &&
    owner.name !== "AliasDeclaration" &&
    owner.name !== "TypeDefinition"
  )
    return;
  switch (owner.name) {
    case "ParameterDeclaration": {
      const fn = owner.parent?.parent?.parent;
      if (fn?.name === "FunctionDefinition" || fn?.name === "LambdaExpression") return fn;
      return;
    }
    case "ForRangeLoop":
      return /^\s*:/u.test(contents.slice(node.to, owner.to)) ? owner : undefined;
    case "TypeDefinition":
      if (owner.getChildren("TypeIdentifier").at(-1)?.from !== node.from) return;
      break;
    case "ClassSpecifier":
    case "StructSpecifier":
    case "EnumSpecifier":
    case "AliasDeclaration":
      if (owner.getChild("TypeIdentifier")?.from !== node.from) return;
      break;
    case "Declaration":
    case "FieldDeclaration":
    case "FunctionDefinition":
      break;
    default:
      return;
  }
  let scope = owner.parent;
  while (scope && !scopes.has(scope.name)) scope = scope.parent;
  return scope;
}

export function createCppLookup(contents: string) {
  const tree = parser.parse(contents);
  const starts = [0];
  for (let i = 0; i < contents.length; i++) if (contents[i] === "\n") starts.push(i + 1);
  const text = (node: SyntaxNode) => contents.slice(node.from, node.to);
  const declaration = (clicked: SyntaxNode, kind = clicked.name) => {
    const symbol = text(clicked);
    const offset = clicked.from;
    const matches: { offset: number; scope: SyntaxNode; body: boolean }[] = [];
    for (
      let pos = contents.indexOf(symbol);
      pos !== -1;
      pos = contents.indexOf(symbol, pos + symbol.length)
    ) {
      const id = tree.resolveInner(pos, 1);
      if (id.from !== pos || id.to !== pos + symbol.length || id.name !== kind) continue;
      const scope = declarationScope(id, contents);
      if (!scope || offset < scope.from || offset >= scope.to) continue;
      const body =
        id.parent?.name === "FunctionDeclarator" && id.parent.parent?.name === "FunctionDefinition";
      if (pos > offset && !body) continue;
      matches.push({ offset: pos, scope, body });
    }
    matches.sort((a, b) => b.scope.from - a.scope.from || Number(b.body) - Number(a.body));
    const [first, second] = matches;
    if (!first || (second && first.scope.from === second.scope.from && first.body === second.body))
      return null;
    return tree.resolveInner(first.offset, 1);
  };

  // Qualify member lookups from the visible declaration. Never route e.g. std::list::size to Eigen.
  const eigenReceiver = (receiver: SyntaxNode | null) => {
    const call = receiver?.name === "CallExpression" ? receiver.firstChild : null;
    const object = call?.name === "FieldExpression" ? call.firstChild : receiver;
    if (object?.name !== "Identifier") return;
    const id = declaration(object);
    if (!id) return;
    let owner = id.parent;
    while (owner?.name.endsWith("Declarator")) owner = owner.parent;
    if (!owner) return;
    const type = contents
      .slice(owner.from, id.from)
      .match(/^(?:(?:const|static|inline|constexpr)\s+)*(Eigen::\w+)/u)?.[1];
    if (!call) return type;
    if (type?.endsWith("EigenSolver") && call.lastChild && text(call.lastChild) === "eigenvalues") {
      // oxlint-disable-next-line t3code/no-untranslated-copy -- C++ receiver type used by the SSH resolver.
      return "Eigen::Vector";
    }
  };

  return ({ line, character }: DefinitionPosition, symbol: string) => {
    if (!symbol) return null;
    const start = starts[line];
    if (start === undefined) return null;
    const offset = start + character;
    const clicked = tree.resolveInner(offset, 1);
    if (clicked.from !== offset || text(clicked) !== symbol) return null;
    const parent = clicked.parent;
    if (clicked.name === "FieldIdentifier" && parent?.name === "FieldExpression") {
      const receiver = eigenReceiver(parent.firstChild);
      return receiver ? receiver + "::" + symbol : null;
    }
    if (!["Identifier", "TypeIdentifier"].includes(clicked.name)) return null;
    if (parent?.name.startsWith("Scoped") && text(parent) === "Eigen::" + symbol)
      return text(parent);
    // Lezer can parse a constructor argument as an unnamed parameter type.
    const argument =
      clicked.name === "TypeIdentifier" &&
      parent?.name === "ParameterDeclaration" &&
      parent.from === clicked.from &&
      parent.to === clicked.to &&
      parent.parent?.parent?.parent?.name === "Declaration";
    const first = declaration(clicked) ?? (argument ? declaration(clicked, "Identifier") : null);
    if (!first) return null;
    const next = starts.findIndex((position) => position > first.from);
    return next < 0 ? starts.length : next;
  };
}
