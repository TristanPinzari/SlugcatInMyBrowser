import Playground from "./Playground";
import styles from "./page.module.css";

// Any element with data-slugcat-terrain is something the Slugcat can stand on
// and climb. Everything else on the page is ignored by the simulation.
export default function Home() {
  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <h1>Slugcat in my browser</h1>
        <p>
          A C# Slugcat simulation compiled to WebAssembly. Boxes with a border are
          terrain. Drag a Slugcat to pick it up and throw it. The bottom of the window
          is the floor: scroll and the Slugcats on it ride along.
        </p>
        <Playground />
      </header>

      <section className={styles.row}>
        <div className={styles.card} data-slugcat-terrain style={{ marginTop: 120 }}>Low ledge</div>
        <div className={styles.card} data-slugcat-terrain style={{ marginTop: 40 }}>High ledge</div>
        <div className={styles.card} data-slugcat-terrain style={{ marginTop: 200 }}>Lower ledge</div>
      </section>

      <section className={styles.row}>
        <div className={`${styles.card} ${styles.tall}`} data-slugcat-terrain>Wall</div>
        <div className={`${styles.card} ${styles.wide}`} data-slugcat-terrain style={{ marginTop: 160 }}>
          Long platform
        </div>
      </section>

      <section className={styles.row}>
        <div className={styles.circle} data-slugcat-terrain="circle" style={{ marginLeft: 260 }}>
          Round
        </div>
      </section>

      <section className={styles.spacer}>
        <p>
          Ledges stay put while you scroll. Scrolling down drops the Slugcats on the floor
          onto whatever ledge is below them; scrolling up scoops them back up.
        </p>
        <div className={styles.card} data-slugcat-terrain style={{ marginTop: 300, marginLeft: "30%" }}>
          Down here
        </div>
      </section>
    </main>
  );
}
