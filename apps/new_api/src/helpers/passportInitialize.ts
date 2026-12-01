import passport from "passport";
import { IJwtPayload } from "../types/authentication";
import envs from "../utils/envConfig";
import { getUserByIDAlongWithRoleModulePermissionService } from "../services/userService";
import { ADMIN_TOKEN_AUDIENCE, ADMIN_TOKEN_ISSUER } from "../services/jwtService";

const JWTstrategy = require("passport-jwt").Strategy;
const ExtractJWT = require("passport-jwt").ExtractJwt;

export const initializePassport = () => {
  // Admin-panel tokens only: algorithm, issuer and audience are pinned, so a token signed with
  // `alg: none`, or a member token, is rejected before the user is loaded.
  const opts = {
    jwtFromRequest: ExtractJWT.fromAuthHeaderWithScheme("Bearer"),
    secretOrKey: envs.JWT_SECRET,
    algorithms: ["HS256"],
    issuer: ADMIN_TOKEN_ISSUER,
    audience: ADMIN_TOKEN_AUDIENCE,
  };

  passport.use(
    "jwt",
    new JWTstrategy(opts, async (jwt_payload: IJwtPayload, done: any) => {
      try {
        // console.log('jwt payload toke ', jwt_payload);

        const user = await getUserByIDAlongWithRoleModulePermissionService({
          id: Number(jwt_payload.id),
        });
        // console.log('user from jwt payload:', user);

        // const user = null;
        if (user) {
          done(null, user);
        } else {
          done(null, false);
        }
      } catch (err) {
        done(err);
      }
    })
  );

  return passport;
};
