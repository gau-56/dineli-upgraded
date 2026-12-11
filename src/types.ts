import 'express-session';

export interface FlashMessage {
  category: string;
  message: string;
}

declare module 'express-session' {
  interface SessionData {
    user_id?: number;
    cafe_id?: number;
    cafe_name?: string;
    cafe_slug?: string;
    role?: string;
    user_name?: string;

    staff_user_id?: number;
    staff_cafe_id?: number;
    staff_cafe_slug?: string;
    staff_name?: string;
    staff_role?: string;

    founder_admin_id?: number;
    founder_email?: string;
    founder_name?: string;
    founder_role?: string;

    flashes?: FlashMessage[];
  }
}
