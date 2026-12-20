import { expect, it } from "vite-plus/test";
import { createCppLookup } from "./cppDefinition";

function lookup(source: string) {
  const find = createCppLookup(source);
  const lines = source.split("\n");
  return (number: number, symbol: string) =>
    find({ line: number - 1, character: lines[number - 1]!.indexOf(symbol) }, symbol);
}

it("resolves the same names in different functions and nested scopes", () => {
  const find = lookup(`void first(bool enabled) {
  int count = 0;
  if (enabled) update(count);
}
void second(int &value,
            bool enabled) {
  int count = value;
  if (enabled) {
    int count = 1;
    update(count);
  }
  value = count;
}`);
  expect(find(3, "count")).toBe(2);
  expect(find(8, "enabled")).toBe(6);
  expect(find(10, "count")).toBe(9);
  expect(find(12, "count")).toBe(7);
  expect(find(12, "value")).toBe(5);
});

it("keeps the range expression distinct from the loop binding and ignores earlier loops", () => {
  const find = lookup(`void process() {
  std::vector<Item> items;
  for (auto &item : items) visit(item);
  for (auto &item : items) {
    visit(item);
  }
  for (int idx = 0; idx < 5; ++idx) {
    update(idx);
  }
}`);
  expect(find(4, "items")).toBe(2);
  expect(find(5, "item")).toBe(4);
  expect(find(8, "idx")).toBe(7);
});

it("prefers the function body over its prototype without guessing a member or overload", () => {
  const find = lookup(`int size();
int size() { return 1; }
void update(int) {}
void update(bool) {}
void test(Box box) {
  int n = size();
  box.size();
  update(n);
}`);
  expect(find(6, "size")).toBe(2);
  expect(find(7, "size")).toBeNull();
  expect(find(8, "update")).toBeNull();
});

it("qualifies Eigen members from the receiver without capturing unrelated members", () => {
  const find = lookup(`void solve(const Eigen::MatrixXd& matrix, std::list<int>& items) {
  Eigen::SelfAdjointEigenSolver<Eigen::MatrixXd> solver(matrix, Eigen::EigenvaluesOnly);
  matrix.rows();
  solver.eigenvalues().allFinite();
  items.size();
  { Box matrix; matrix.rows(); }
}`);
  expect(find(1, "MatrixXd")).toBe("Eigen::MatrixXd");
  expect(find(2, "matrix")).toBe(1);
  expect(find(3, "rows")).toBe("Eigen::MatrixXd::rows");
  expect(find(4, "eigenvalues")).toBe("Eigen::SelfAdjointEigenSolver::eigenvalues");
  expect(find(4, "allFinite")).toBe("Eigen::Vector::allFinite");
  expect(find(5, "size")).toBeNull();
  expect(find(6, "rows")).toBeNull();
});
