export const vi = { stubGlobal: (name, value) => { globalThis[name] = value; }, fn: (f) => f ?? (() => undefined), spyOn: () => ({ mockReturnValue() {}, mockImplementation() {} }) };
export const expect = () => { throw new Error('no expectations in a spike'); };
