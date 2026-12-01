export interface IJwtPayload {
  id: string | number;
  email: string;
  iat?: number;
  exp?: number;
}