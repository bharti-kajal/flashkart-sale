# FlashKart – High-Concurrency Flash Sale Backend

A scalable backend application designed to handle flash sales where thousands of users attempt to purchase limited-stock products simultaneously.

The primary objective is to prevent overselling, maintain data consistency, support concurrent requests and provide reliable checkout operations.

## 1. Technology Stack

| Technology | Purpose |
|---|---|
| Node.js    | Backend runtime |
| TypeScript | Type safety and maintainability |
| Fastify    | High-performance HTTP framework |
| TypeORM    | ORM and database management |
| PostgreSQL | Primary relational database |
| Redis      | Atomic stock reservation and caching |
| JWT        | Authentication and authorization |
| Docker     | Application dependency management |
| Docker Compose | Local development environment |
| Jest | Unit and integration testing |
| Swagger | API documentation |

## 2. Project Objectives
The system must support:

- Thousands of simultaneous purchase requests.
- No stock overselling.
- Atomic stock reservation using Redis.
- Five-minute reservation expiry.
- Reliable checkout using PostgreSQL transactions.
- Idempotent order creation.
- Product caching and cache invalidation.
- Horizontal application scaling.
- Centralized error handling.
- Clean and maintainable architecture.

## 3. System Architecture
                 
                 Client Applications
                         |
                         v
                   Load Balancer
                         |
              -----------------------
              |          |          |
              v          v          v
           Fastify    Fastify    Fastify
           Server 1   Server 2   Server N
              |          |          |
              -----------------------
                         |
                  Service Layer
                         |
          -----------------------------
          |                           |
          v                           v
        Redis                     PostgreSQL
          |                           |
    Stock Reservation            Users
    Product Cache                Products
    Reservation TTL              Carts
    Atomic Operations            Cart Items
                                 Reservations
                                 Orders
                                 Order Items

## 4. Core Modules

### User Module
- User management.
- Authentication.
- JWT authorization.

### Product Module
- Product management.
- Product details.
- Stock information.
- Product caching.

### Cart Module
- Create and manage carts.
- Add products to cart.
- Manage cart items.

### Reservation Module
- Check available stock.
- Reserve stock atomically.
- Five-minute reservation expiry.
- Release expired reservations.
- Prevent concurrent overselling.

### Order Module
- Validate reservations.
- Process checkout.
- Create orders.
- Manage order status.
- Handle idempotency.
- Database transaction management.

## 5. Database Design

Core entities:

1. User
2. Product
3. Cart
4. CartItem
5. Order
6. Reservation
7. OrderItem


Project Goal: Build a reliable, scalable and concurrency-safe flash-sale backend using Node.js, TypeScript, Fastify, TypeORM, PostgreSQL and Redis.