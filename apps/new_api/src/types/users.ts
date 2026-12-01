export interface RequestUserType {
  id: number;
  email: string;
  first_name: string;
  last_name: string;
  status: string;
  profile_picture: string | null;
  is_active: boolean;
  is_verified: boolean;
  is_suspended: boolean;
  roles: Array<{
    id: number;
    name: string;
    key: string;
    is_active: boolean;
    modules: Array<{
      id: number;
      name: string;
      key: string;
      permissions: Array<{
        id: number;
        name: string;
        key: string;
      }>;
    }>;
  }>;
}
