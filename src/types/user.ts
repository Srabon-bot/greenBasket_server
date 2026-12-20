export type Role = 'customer' | 'manager' | 'admin';

export type RequestUser = {
  id: string;
  role: Role;
  name: string;
  email: string;
  storeId: string | null;
};
