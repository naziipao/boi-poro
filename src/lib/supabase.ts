import { createClient } from "@supabase/supabase-js";
import { offlineFetch } from "./offlineQueue";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
  // Remembers reads and queues annotation edits while there is no connection
  global: { fetch: offlineFetch },
});

export interface Folder {
  id: string;
  user_id: string;
  name: string;
  parent_id: string | null;
  color: string;
  created_at: string;
}

export interface Book {
  id: string;
  user_id: string;
  folder_id: string | null;
  title: string;
  drive_file_id: string;
  file_size: number;
  total_pages: number;
  /** This person's own progress (filled in from reading_progress, not stored on the book) */
  last_page: number;
  cover_data_url: string | null;
  created_at: string;
  last_opened_at: string | null;
}

export interface Bookmark {
  id: string;
  book_id: string;
  user_id: string;
  page_number: number;
  title: string;
  color: string;
  created_at: string;
}

export interface HighlightRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Highlight {
  id: string;
  user_id: string;
  book_id: string;
  page_number: number;
  text_content: string;
  color: string;
  rects: HighlightRect[];
  note: string | null;
  created_at: string;
}

export interface StrokePoint {
  x: number;
  y: number;
}

export interface DrawingStroke {
  id: string;
  user_id: string;
  book_id: string;
  page_number: number;
  color: string;
  stroke_width: number;
  points: StrokePoint[];
  created_at: string;
}

/** Every `books` column except the heavy base64 cover image. */
export const BOOK_LIST_COLUMNS =
  "id,user_id,folder_id,title,drive_file_id,file_size,total_pages,last_page,created_at,last_opened_at";
