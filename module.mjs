// @ts-check
import { appRoot } from "@prisma/composer";
import exajunApiService from "./service.mjs";

export default appRoot("awesome-magenta-pig", ({ provision }) => {
  provision(exajunApiService, { id: "exajunapi" });
});
