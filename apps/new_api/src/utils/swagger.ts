import path from "path";
import swaggerJSDoc from "swagger-jsdoc";
import { SwaggerUiOptions } from "swagger-ui-express";

const swaggerOptions: swaggerJSDoc.Options = {
  swaggerDefinition: {
    openapi: "3.0.3",
    info: {
      title: "MobPilot API",
      version: "1.0.0",
      description: "MobPilot API: accounts, sessions and organizations",

      license: {
        name: "ISC",
        url: "https://opensource.org/licenses/ISC",
      },
    },
    servers: [
      {
        url: process.env.API_URL + "/api",
      },
    ],
  },
  apis: [path.resolve(__dirname + "/../swagger/*.yaml")],
};

export const swaggerSpec = swaggerJSDoc(swaggerOptions);

export const swaggerUiOptions: SwaggerUiOptions = {
  customSiteTitle: "MobPilot API Documentation",
};

export default swaggerSpec;
