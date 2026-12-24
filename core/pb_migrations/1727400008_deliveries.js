// Creates the deliveries collection.
migrate(
  (app) => {
    const c = new Collection({
      name: "deliveries",
      type: "base",
      fields: [
        { name: "at", type: "text", required: true },
        { name: "key", type: "text", required: true },
        { name: "created", type: "autodate", onCreate: true, onUpdate: false },
      ],
      indexes: ["CREATE INDEX idx_deliveries_at ON deliveries (at)"],
    });
    app.save(c);
  },
  (app) => {
    app.delete(app.findCollectionByNameOrId("deliveries"));
  },
);
