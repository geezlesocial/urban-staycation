export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "17.2"
  }
  public: {
    Tables: {
      addons: {
        Row: {
          charge_per: string
          description: string | null
          id: string
          is_active: boolean
          name: string
          price_minor: number
          property_id: string
        }
        ComputedFields: never
        Insert: {
          charge_per?: string
          description?: string | null
          id?: string
          is_active?: boolean
          name: string
          price_minor: number
          property_id: string
        }
        Update: {
          charge_per?: string
          description?: string | null
          id?: string
          is_active?: boolean
          name?: string
          price_minor?: number
          property_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "addons_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
        ]
      }
      announcements: {
        Row: {
          created_at: string
          ends_at: string | null
          id: string
          is_active: boolean
          is_demo: boolean
          link_label: string | null
          link_url: string | null
          message: string
          starts_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          ends_at?: string | null
          id?: string
          is_active?: boolean
          is_demo?: boolean
          link_label?: string | null
          link_url?: string | null
          message: string
          starts_at?: string
        }
        Update: {
          created_at?: string
          ends_at?: string | null
          id?: string
          is_active?: boolean
          is_demo?: boolean
          link_label?: string | null
          link_url?: string | null
          message?: string
          starts_at?: string
        }
        Relationships: []
      }
      booking_events: {
        Row: {
          actor_id: string | null
          booking_id: string
          created_at: string
          from_status: string | null
          id: number
          note: string | null
          to_status: string
        }
        ComputedFields: never
        Insert: {
          actor_id?: string | null
          booking_id: string
          created_at?: string
          from_status?: string | null
          id?: never
          note?: string | null
          to_status: string
        }
        Update: {
          actor_id?: string | null
          booking_id?: string
          created_at?: string
          from_status?: string | null
          id?: never
          note?: string | null
          to_status?: string
        }
        Relationships: [
          {
            foreignKeyName: "booking_events_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
        ]
      }
      booking_units: {
        Row: {
          booking_id: string
          unit_id: string
          unit_name: string
        }
        ComputedFields: never
        Insert: {
          booking_id: string
          unit_id: string
          unit_name: string
        }
        Update: {
          booking_id?: string
          unit_id?: string
          unit_name?: string
        }
        Relationships: [
          {
            foreignKeyName: "booking_units_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_units_unit_id_fkey"
            columns: ["unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["id"]
          },
        ]
      }
      bookings: {
        Row: {
          adults: number
          arrival: string
          children: number
          created_at: string
          currency: string
          departure: string
          deposit_minor: number
          guest_email: string
          guest_name: string
          guest_phone: string | null
          guest_token_hash: string
          hold_expires_at: string | null
          id: string
          infants: number
          is_demo: boolean
          promotion_id: string | null
          property_id: string
          quote: NonNullable<Json>
          reference: string
          special_requests: string | null
          status: string
          total_minor: number
          updated_at: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          adults?: number
          arrival: string
          children?: number
          created_at?: string
          currency: string
          departure: string
          deposit_minor: number
          guest_email: string
          guest_name: string
          guest_phone?: string | null
          guest_token_hash: string
          hold_expires_at?: string | null
          id?: string
          infants?: number
          is_demo?: boolean
          promotion_id?: string | null
          property_id: string
          quote: NonNullable<Json>
          reference: string
          special_requests?: string | null
          status?: string
          total_minor: number
          updated_at?: string
          user_id?: string | null
        }
        Update: {
          adults?: number
          arrival?: string
          children?: number
          created_at?: string
          currency?: string
          departure?: string
          deposit_minor?: number
          guest_email?: string
          guest_name?: string
          guest_phone?: string | null
          guest_token_hash?: string
          hold_expires_at?: string | null
          id?: string
          infants?: number
          is_demo?: boolean
          promotion_id?: string | null
          property_id?: string
          quote?: NonNullable<Json>
          reference?: string
          special_requests?: string | null
          status?: string
          total_minor?: number
          updated_at?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "bookings_promotion_id_fkey"
            columns: ["promotion_id"]
            isOneToOne: false
            referencedRelation: "promotions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bookings_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
        ]
      }
      conversations: {
        Row: {
          assigned_to: string | null
          booking_id: string | null
          created_at: string
          guest_last_read_at: string
          id: string
          last_message_at: string
          staff_last_read_at: string | null
          status: string
          subject: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          assigned_to?: string | null
          booking_id?: string | null
          created_at?: string
          guest_last_read_at?: string
          id?: string
          last_message_at?: string
          staff_last_read_at?: string | null
          status?: string
          subject: string
          user_id: string
        }
        Update: {
          assigned_to?: string | null
          booking_id?: string | null
          created_at?: string
          guest_last_read_at?: string
          id?: string
          last_message_at?: string
          staff_last_read_at?: string | null
          status?: string
          subject?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "conversations_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
        ]
      }
      destinations: {
        Row: {
          blurb: string | null
          country: string
          created_at: string
          id: string
          image_url: string | null
          is_demo: boolean
          name: string
          region: string | null
          slug: string
          timezone: string
        }
        ComputedFields: never
        Insert: {
          blurb?: string | null
          country: string
          created_at?: string
          id?: string
          image_url?: string | null
          is_demo?: boolean
          name: string
          region?: string | null
          slug: string
          timezone: string
        }
        Update: {
          blurb?: string | null
          country?: string
          created_at?: string
          id?: string
          image_url?: string | null
          is_demo?: boolean
          name?: string
          region?: string | null
          slug?: string
          timezone?: string
        }
        Relationships: []
      }
      faqs: {
        Row: {
          answer: string
          category: string
          id: string
          is_demo: boolean
          is_published: boolean
          question: string
          sort_order: number
        }
        ComputedFields: never
        Insert: {
          answer: string
          category?: string
          id?: string
          is_demo?: boolean
          is_published?: boolean
          question: string
          sort_order?: number
        }
        Update: {
          answer?: string
          category?: string
          id?: string
          is_demo?: boolean
          is_published?: boolean
          question?: string
          sort_order?: number
        }
        Relationships: []
      }
      messages: {
        Row: {
          body: string
          client_id: string | null
          conversation_id: string
          created_at: string
          id: string
          sender_id: string
          sender_role: string
        }
        ComputedFields: never
        Insert: {
          body: string
          client_id?: string | null
          conversation_id: string
          created_at?: string
          id?: string
          sender_id: string
          sender_role: string
        }
        Update: {
          body?: string
          client_id?: string | null
          conversation_id?: string
          created_at?: string
          id?: string
          sender_id?: string
          sender_role?: string
        }
        Relationships: [
          {
            foreignKeyName: "messages_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
        ]
      }
      newsletter_subscribers: {
        Row: {
          consent_text: string
          consented_at: string
          email: string
          id: string
          source: string | null
        }
        ComputedFields: never
        Insert: {
          consent_text: string
          consented_at?: string
          email: string
          id?: string
          source?: string | null
        }
        Update: {
          consent_text?: string
          consented_at?: string
          email?: string
          id?: string
          source?: string | null
        }
        Relationships: []
      }
      payment_events: {
        Row: {
          event_id: string
          event_type: string
          id: number
          outcome: string | null
          payload: Json | null
          payment_id: string | null
          provider: string
          received_at: string
        }
        ComputedFields: never
        Insert: {
          event_id: string
          event_type: string
          id?: never
          outcome?: string | null
          payload?: Json | null
          payment_id?: string | null
          provider: string
          received_at?: string
        }
        Update: {
          event_id?: string
          event_type?: string
          id?: never
          outcome?: string | null
          payload?: Json | null
          payment_id?: string | null
          provider?: string
          received_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "payment_events_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: false
            referencedRelation: "payments"
            referencedColumns: ["id"]
          },
        ]
      }
      payments: {
        Row: {
          amount_minor: number
          booking_id: string
          created_at: string
          currency: string
          id: string
          idempotency_key: string
          kind: string
          provider: string
          provider_ref: string | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount_minor: number
          booking_id: string
          created_at?: string
          currency: string
          id?: string
          idempotency_key: string
          kind: string
          provider: string
          provider_ref?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          amount_minor?: number
          booking_id?: string
          created_at?: string
          currency?: string
          id?: string
          idempotency_key?: string
          kind?: string
          provider?: string
          provider_ref?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "payments_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          created_at: string
          display_name: string | null
          id: string
          marketing_consent: boolean
          phone: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          display_name?: string | null
          id: string
          marketing_consent?: boolean
          phone?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          display_name?: string | null
          id?: string
          marketing_consent?: boolean
          phone?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      promotions: {
        Row: {
          code: string
          created_at: string
          description: string | null
          ends_on: string | null
          id: string
          is_active: boolean
          is_demo: boolean
          is_public: boolean
          kind: string
          label: string
          max_redemptions: number | null
          min_nights: number
          property_id: string | null
          redeemed_count: number
          starts_on: string | null
          value: number
        }
        ComputedFields: never
        Insert: {
          code: string
          created_at?: string
          description?: string | null
          ends_on?: string | null
          id?: string
          is_active?: boolean
          is_demo?: boolean
          is_public?: boolean
          kind: string
          label: string
          max_redemptions?: number | null
          min_nights?: number
          property_id?: string | null
          redeemed_count?: number
          starts_on?: string | null
          value: number
        }
        Update: {
          code?: string
          created_at?: string
          description?: string | null
          ends_on?: string | null
          id?: string
          is_active?: boolean
          is_demo?: boolean
          is_public?: boolean
          kind?: string
          label?: string
          max_redemptions?: number | null
          min_nights?: number
          property_id?: string | null
          redeemed_count?: number
          starts_on?: string | null
          value?: number
        }
        Relationships: [
          {
            foreignKeyName: "promotions_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
        ]
      }
      properties: {
        Row: {
          accessibility: string[]
          amenities: string[]
          base_occupancy: number
          cancellation_policy: string
          check_in_time: string
          check_out_time: string
          cleaning_fee_minor: number
          collection: string | null
          cover_image: string | null
          created_at: string
          currency: string
          deposit_bps: number
          description: string | null
          destination_id: string
          extra_guest_fee_minor: number
          host_user_id: string | null
          house_rules: string[]
          id: string
          instant_book: boolean
          is_demo: boolean
          is_featured: boolean
          lat: number | null
          lead_days: number
          lng: number | null
          max_nights: number
          min_nights: number
          monthly_discount_bps: number
          name: string
          neighbourhood: string | null
          property_type: string
          rating_avg: number
          rating_count: number
          service_fee_bps: number
          slug: string
          status: string
          tagline: string | null
          tax_bps: number
          timezone: string
          updated_at: string
          weekend_bps: number
          weekly_discount_bps: number
        }
        ComputedFields: never
        Insert: {
          accessibility?: string[]
          amenities?: string[]
          base_occupancy?: number
          cancellation_policy?: string
          check_in_time?: string
          check_out_time?: string
          cleaning_fee_minor?: number
          collection?: string | null
          cover_image?: string | null
          created_at?: string
          currency: string
          deposit_bps?: number
          description?: string | null
          destination_id: string
          extra_guest_fee_minor?: number
          host_user_id?: string | null
          house_rules?: string[]
          id?: string
          instant_book?: boolean
          is_demo?: boolean
          is_featured?: boolean
          lat?: number | null
          lead_days?: number
          lng?: number | null
          max_nights?: number
          min_nights?: number
          monthly_discount_bps?: number
          name: string
          neighbourhood?: string | null
          property_type: string
          rating_avg?: number
          rating_count?: number
          service_fee_bps?: number
          slug: string
          status?: string
          tagline?: string | null
          tax_bps?: number
          timezone: string
          updated_at?: string
          weekend_bps?: number
          weekly_discount_bps?: number
        }
        Update: {
          accessibility?: string[]
          amenities?: string[]
          base_occupancy?: number
          cancellation_policy?: string
          check_in_time?: string
          check_out_time?: string
          cleaning_fee_minor?: number
          collection?: string | null
          cover_image?: string | null
          created_at?: string
          currency?: string
          deposit_bps?: number
          description?: string | null
          destination_id?: string
          extra_guest_fee_minor?: number
          host_user_id?: string | null
          house_rules?: string[]
          id?: string
          instant_book?: boolean
          is_demo?: boolean
          is_featured?: boolean
          lat?: number | null
          lead_days?: number
          lng?: number | null
          max_nights?: number
          min_nights?: number
          monthly_discount_bps?: number
          name?: string
          neighbourhood?: string | null
          property_type?: string
          rating_avg?: number
          rating_count?: number
          service_fee_bps?: number
          slug?: string
          status?: string
          tagline?: string | null
          tax_bps?: number
          timezone?: string
          updated_at?: string
          weekend_bps?: number
          weekly_discount_bps?: number
        }
        Relationships: [
          {
            foreignKeyName: "properties_destination_id_fkey"
            columns: ["destination_id"]
            isOneToOne: false
            referencedRelation: "destinations"
            referencedColumns: ["id"]
          },
        ]
      }
      property_images: {
        Row: {
          alt: string
          caption: string
          category: string
          id: string
          media_asset_id: string | null
          media_kind: string
          property_id: string
          sort_order: number
          title: string
          url: string
        }
        ComputedFields: never
        Insert: {
          alt: string
          caption?: string
          category?: string
          id?: string
          media_asset_id?: string | null
          media_kind?: string
          property_id: string
          sort_order?: number
          title?: string
          url: string
        }
        Update: {
          alt?: string
          caption?: string
          category?: string
          id?: string
          media_asset_id?: string | null
          media_kind?: string
          property_id?: string
          sort_order?: number
          title?: string
          url?: string
        }
        Relationships: [
          {
            foreignKeyName: "property_images_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
        ]
      }
      rate_rules: {
        Row: {
          adjust_bps: number
          ends_on: string
          id: string
          kind: string
          label: string
          property_id: string
          starts_on: string
        }
        ComputedFields: never
        Insert: {
          adjust_bps: number
          ends_on: string
          id?: string
          kind: string
          label: string
          property_id: string
          starts_on: string
        }
        Update: {
          adjust_bps?: number
          ends_on?: string
          id?: string
          kind?: string
          label?: string
          property_id?: string
          starts_on?: string
        }
        Relationships: [
          {
            foreignKeyName: "rate_rules_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
        ]
      }
      reviews: {
        Row: {
          author_name: string
          body: string
          booking_id: string | null
          created_at: string
          id: string
          is_demo: boolean
          property_id: string
          rating: number
          status: string
          stayed_on: string | null
          title: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          author_name: string
          body: string
          booking_id?: string | null
          created_at?: string
          id?: string
          is_demo?: boolean
          property_id: string
          rating: number
          status?: string
          stayed_on?: string | null
          title?: string | null
          user_id?: string | null
        }
        Update: {
          author_name?: string
          body?: string
          booking_id?: string | null
          created_at?: string
          id?: string
          is_demo?: boolean
          property_id?: string
          rating?: number
          status?: string
          stayed_on?: string | null
          title?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "reviews_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: true
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reviews_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
        ]
      }
      site_settings: {
        Row: {
          key: string
          updated_at: string
          value: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          key: string
          updated_at?: string
          value: NonNullable<Json>
        }
        Update: {
          key?: string
          updated_at?: string
          value?: NonNullable<Json>
        }
        Relationships: []
      }
      unit_allocations: {
        Row: {
          booking_id: string | null
          created_at: string
          expires_at: string | null
          id: string
          kind: string
          note: string | null
          status: string
          stay: unknown
          unit_id: string
        }
        ComputedFields: never
        Insert: {
          booking_id?: string | null
          created_at?: string
          expires_at?: string | null
          id?: string
          kind: string
          note?: string | null
          status?: string
          stay: unknown
          unit_id: string
        }
        Update: {
          booking_id?: string | null
          created_at?: string
          expires_at?: string | null
          id?: string
          kind?: string
          note?: string | null
          status?: string
          stay?: unknown
          unit_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "unit_allocations_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "unit_allocations_unit_id_fkey"
            columns: ["unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["id"]
          },
        ]
      }
      units: {
        Row: {
          base_price_minor: number
          bathrooms: number
          bed_summary: string | null
          bedrooms: number
          beds: number
          created_at: string
          id: string
          is_active: boolean
          max_guests: number
          name: string
          property_id: string
        }
        ComputedFields: never
        Insert: {
          base_price_minor: number
          bathrooms?: number
          bed_summary?: string | null
          bedrooms?: number
          beds?: number
          created_at?: string
          id?: string
          is_active?: boolean
          max_guests?: number
          name: string
          property_id: string
        }
        Update: {
          base_price_minor?: number
          bathrooms?: number
          bed_summary?: string | null
          bedrooms?: number
          beds?: number
          created_at?: string
          id?: string
          is_active?: boolean
          max_guests?: number
          name?: string
          property_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "units_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
        ]
      }
      user_roles: {
        Row: {
          created_at: string
          id: string
          property_id: string | null
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          property_id?: string | null
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          property_id?: string | null
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      wishlists: {
        Row: {
          created_at: string
          property_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          property_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          property_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "wishlists_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      read_my_email_notification_preferences: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      save_my_email_notification_preferences: {
        Args: {
          p_expected_version: number
          p_review_invitation_email: boolean
          p_unread_message_email: boolean
        }
        Returns: number
      }
      request_notification_email_manual_retry: {
        Args: {
          p_event_key: string
          p_expected_attempts: number
          p_expected_manual_retry_count: number
        }
        Returns: boolean
      }
      available_unit_ids: {
        Args: { p_arrival: string; p_departure: string; p_property: string }
        Returns: string[]
      }
      create_booking_hold: {
        Args: {
          p_adults: number
          p_arrival: string
          p_children: number
          p_currency: string
          p_departure: string
          p_deposit: number
          p_email: string
          p_hold_minutes: number
          p_infants: number
          p_name: string
          p_phone: string
          p_promo: string
          p_property: string
          p_quote: Json
          p_requests: string
          p_token_hash: string
          p_total: number
          p_unit_ids: string[]
          p_user: string
        }
        Returns: {
          hold_expires_at: string
          reference: string
        }[]
      }
      finalize_booking_hold: {
        Args: { p_extend_minutes?: number; p_next: string; p_reference: string }
        Returns: string
      }
      guest_cancel_booking: {
        Args: { p_actor: string; p_reference: string }
        Returns: string
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      is_staff: { Args: { _user_id: string }; Returns: boolean }
      purge_demo_data: { Args: Record<PropertyKey, never>; Returns: undefined }
      record_provider_payment: {
        Args: {
          p_amount: number
          p_currency: string
          p_event_id: string
          p_event_type: string
          p_payload: Json
          p_provider: string
          p_provider_ref: string
        }
        Returns: string
      }
      release_expired_holds: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      search_properties: {
        Args: {
          p_accessibility?: string[]
          p_amenities?: string[]
          p_arrival?: string
          p_bedrooms?: number
          p_cancellation?: string[]
          p_departure?: string
          p_destination?: string
          p_discounted?: boolean
          p_guests?: number
          p_include_demo?: boolean
          p_instant?: boolean
          p_limit?: number
          p_max_price?: number
          p_min_price?: number
          p_min_rating?: number
          p_offset?: number
          p_sort?: string
          p_types?: string[]
          p_units?: number
        }
        Returns: {
          available_units: number
          cancellation_policy: string
          cover_image: string
          currency: string
          destination_name: string
          destination_slug: string
          from_price_minor: number
          id: string
          instant_book: boolean
          is_demo: boolean
          max_bedrooms: number
          max_guests: number
          name: string
          neighbourhood: string
          property_type: string
          rating_avg: number
          rating_count: number
          slug: string
          tagline: string
          total_count: number
          weekly_discount_bps: number
        }[]
      }
      staff_decide_booking: {
        Args: {
          p_actor: string
          p_booking: string
          p_next: string
          p_note: string
        }
        Returns: string
      }
    }
    Enums: {
      app_role: "owner" | "admin" | "staff" | "support" | "housekeeping"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["owner", "admin", "staff", "support", "housekeeping"],
    },
  },
} as const
