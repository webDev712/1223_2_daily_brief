import styles from './Path.module.css';

export default function Path({path_string}: {path_string: string[]}) {
    return (
        <div className={styles.path}>
            {path_string[0]}
            {path_string.slice(1).map((step, index) => {
                return (<div key={`${index}-${step}`}>
                    <span>/</span>
                    <div>{step}</div>
                </div>)
            })}
        </div>
    )
}
