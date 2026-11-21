import { defineService } from "fuyu-plugin/services";

type SecretsMethods = {
  list(): { names: string[] };
  get(input: { name: string }): { value: string | null };
  set(input: { name: string; value: string }): { names: string[] };
  remove(input: { name: string }): { names: string[] };
};

export const secretsV1 = defineService<SecretsMethods>("secrets/v1", { methods: { list: true, get: true, set: true, remove: true } });
